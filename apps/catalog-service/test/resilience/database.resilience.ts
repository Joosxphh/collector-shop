import { randomUUID } from 'node:crypto';
import { OutboxEvent } from '@collector/messaging';
import type { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Article } from '../../src/articles/article.entity';
import type { Category } from '../../src/categories/category.entity';
import type { Shop } from '../../src/shops/shop.entity';
import { type CatalogDatabase, startCatalogDatabase } from '../support/catalog-database';
import { eventually } from '../support/eventually';
import { SELLER } from '../support/identity';
import { Seed } from '../support/seed';
import { CONTAINER_TIMEOUT, createTestApp, resetCatalog } from '../support/test-app';
import {
  FaultInjector,
  type FaultyLink,
  INTERNAL_DETAIL,
  record,
  timedFetch,
} from '../support/toxiproxy';

/** COL-35 : le catalogue quand PostgreSQL est lent ou muet. */
describe('Résilience : PostgreSQL lent ou muet (catalog-service)', () => {
  let database: CatalogDatabase;
  let faults: FaultInjector;
  let link: FaultyLink;
  let app: INestApplication;
  let shop: Shop;
  let category: Category;
  let article: Article;

  beforeAll(async () => {
    [database, faults] = await Promise.all([startCatalogDatabase(), FaultInjector.start()]);
    link = await faults.link('postgres', `${database.container.getIpAddress('bridge')}:5432`);
    app = await createTestApp({ databaseUrl: link.through(database.url) });
    await app.listen(0);
  }, CONTAINER_TIMEOUT);

  afterAll(async () => {
    await app?.close();
    await Promise.all([database?.container.stop(), faults?.stop()]);
  });

  beforeEach(async () => {
    await resetCatalog(app);
    const seed = new Seed(app);
    shop = await seed.shop(SELLER['x-user-id']);
    category = await seed.category('Posters');
    article = await seed.article(shop, category);
  });

  // Connexions fermées de force : un scénario en échec n'en laisse pas de bloquées au suivant.
  afterEach(async () => {
    await link.heal();
    await link.dropConnections();
    await eventually(
      () =>
        app
          .get(DataSource)
          .query('SELECT 1')
          .then(
            () => true,
            () => false,
          ),
      Boolean,
    );
  });

  const submission = (idempotencyKey?: string) => ({
    method: 'POST',
    headers: {
      ...SELLER,
      'content-type': 'application/json',
      ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
    },
    body: JSON.stringify({
      shopId: shop.id,
      categoryId: category.id,
      title: 'Affiche originale signée',
      description: 'Affiche de concert signée par le groupe, très bon état.',
      priceCents: 12_000,
      shippingCents: 800,
      photoUrls: ['https://images.collector.test/affiche.jpg'],
    }),
  });

  const REQUESTS: [string, () => [string, RequestInit?]][] = [
    ['GET /articles', () => ['/articles']],
    ['GET /articles/:id', () => [`/articles/${article.id}`]],
    ['POST /articles', () => ['/articles', submission()]],
  ];

  describe.each([
    ['lent (8 s)', () => link.slow(8_000)],
    ['muet', () => link.mute()],
  ])('PostgreSQL %s', (fault, inject) => {
    it.each(REQUESTS)('%s répond 503 en moins de 5 s, sans détail interne', async (name, req) => {
      await inject();

      const response = await timedFetch(app, ...req());

      record('catalog-service', `PostgreSQL ${fault} : ${name}`, response);
      expect(response.status).toBe(503);
      expect(response.ms).toBeLessThan(5_000);
      expect(JSON.parse(response.body)).toMatchObject({ statusCode: 503 });
      expect(response.body).not.toMatch(INTERNAL_DETAIL);
    });

    it('répond aussi 503 à temps à 30 clients simultanés (plus que de connexions)', async () => {
      await inject();

      const responses = await Promise.all(
        Array.from({ length: 30 }, () => timedFetch(app, '/articles')),
      );

      const slowest = Math.max(...responses.map(({ ms }) => ms));
      const statuses = [...new Set(responses.map(({ status }) => status))];
      record('catalog-service', `PostgreSQL ${fault} : 30 × GET /articles`, {
        status: statuses.join(),
        ms: slowest,
      });
      expect(statuses).toEqual([503]);
      expect(slowest).toBeLessThan(5_000);
    });

    it('la disponibilité échoue, pas la vie : Kubernetes retire le pod sans le tuer', async () => {
      expect(await timedFetch(app, '/health/ready')).toMatchObject({ status: 200 });
      await inject();

      const ready = await timedFetch(app, '/health/ready');
      const alive = await timedFetch(app, '/health');

      record('catalog-service', `PostgreSQL ${fault} : GET /health/ready`, ready);
      expect(ready.status).toBe(503);
      // timeoutSeconds de la sonde (infra/helm/collector/values.yaml).
      expect(ready.ms).toBeLessThan(2_000);
      expect(ready.body).not.toMatch(INTERNAL_DETAIL);
      expect(alive).toMatchObject({ status: 200 });
    });

    it('reprend seul au retour de la base, sans article à moitié enregistré', async () => {
      await inject();
      const refused = await timedFetch(app, ...REQUESTS[2][1]());
      expect(refused.status).not.toBe(201);
      await link.heal();

      const start = Date.now();
      await eventually(
        () => timedFetch(app, '/articles'),
        ({ status }) => status === 200,
        10_000,
      );
      record('catalog-service', `PostgreSQL ${fault} : reprise`, { ms: Date.now() - start });
      // La soumission sans succès n'a rien laissé, même plus tard : le vendeur peut recommencer.
      await new Promise((resolve) => setTimeout(resolve, 2_000));
      expect(await app.get(DataSource).getRepository(Article).count()).toBe(1);
    });
  });

  describe('même Idempotency-Key : un seul article', () => {
    /** Articles créés par les soumissions (hors celui du jeu de données) et leurs événements. */
    async function created(): Promise<{ articles: string[]; events: number }> {
      const dataSource = app.get(DataSource);
      const articles = await dataSource.getRepository(Article).find();
      return {
        articles: articles.map(({ id }) => id).filter((id) => id !== article.id),
        events: await dataSource.getRepository(OutboxEvent).count(),
      };
    }

    it('première soumission pendant que PostgreSQL est lent, puis nouvel essai', async () => {
      const key = randomUUID();
      await link.slow(8_000);
      const first = await timedFetch(app, '/articles', submission(key));
      expect(first.status).not.toBe(201);
      await link.heal();

      const retry = await timedFetch(app, '/articles', submission(key));

      expect(retry.status).toBe(201);
      // Laisse à la première soumission le temps d'aboutir, si elle n'a pas été annulée.
      await new Promise((resolve) => setTimeout(resolve, 2_000));
      expect(await created()).toEqual({ articles: [JSON.parse(retry.body).id], events: 1 });
    });

    it('article enregistré, mais confirmation trop lente pour le client', async () => {
      // Validation (COMMIT) de 5 s : PostgreSQL la termine même si le service n'attend plus.
      const dataSource = app.get(DataSource);
      await dataSource.query(`CREATE FUNCTION catalog.slow_commit() RETURNS trigger
        LANGUAGE plpgsql AS 'BEGIN PERFORM pg_sleep(5); RETURN NULL; END'`);
      await dataSource.query(`CREATE CONSTRAINT TRIGGER slow_commit AFTER INSERT
        ON catalog.articles DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW EXECUTE FUNCTION catalog.slow_commit()`);
      const key = randomUUID();
      try {
        const first = await timedFetch(app, '/articles', submission(key));
        record('catalog-service', 'COMMIT de 5 s : POST /articles', first);
        expect(first.status).toBe(503);
        expect(first.ms).toBeLessThan(5_000);

        const retry = await timedFetch(app, '/articles', submission(key));

        record('catalog-service', 'COMMIT de 5 s : nouvel essai, même clé', {
          status: retry.status,
          ms: retry.ms,
        });
        expect(retry.status).toBe(201);
        expect(await created()).toEqual({ articles: [JSON.parse(retry.body).id], events: 1 });
      } finally {
        await dataSource.query('DROP FUNCTION catalog.slow_commit() CASCADE');
      }
    });
  });
});
