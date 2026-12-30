import { randomUUID } from 'node:crypto';
import { OutboxEvent } from '@collector/messaging';
import type { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Article } from '../../src/articles/article.entity';
import type { Category } from '../../src/categories/category.entity';
import type { Shop } from '../../src/shops/shop.entity';
import { type CatalogDatabase, startCatalogDatabase } from '../support/catalog-database';
import { SELLER } from '../support/identity';
import { Seed } from '../support/seed';
import { CONTAINER_TIMEOUT, createTestApp, resetCatalog } from '../support/test-app';
import { record, timedFetch } from '../support/toxiproxy';

/** Ouverture lente, mais sous les 5 s laissées à une réponse. */
const OPENING_SECONDS = 2.5;

/**
 * Anomalie A1 (docs/strategie-de-test.md) : sur une machine chargée, PostgreSQL met plus de
 * temps à ouvrir une connexion, puis répond normalement. Ce n'est pas une panne : les
 * soumissions doivent aboutir, pas recevoir 503.
 */
describe('Résilience : ouverture lente des connexions à PostgreSQL (catalog-service)', () => {
  let database: CatalogDatabase;
  let app: INestApplication;
  let shop: Shop;
  let category: Category;

  /** Requête SQL de l'administrateur de la base, hors du service. */
  async function admin(sql: string): Promise<void> {
    const { exitCode, output } = await database.container.exec([
      ...['psql', '-U', 'collector', '-d', 'collector', '-v', 'ON_ERROR_STOP=1', '-c', sql],
    ]);
    if (exitCode !== 0) {
      throw new Error(output);
    }
  }

  beforeAll(async () => {
    database = await startCatalogDatabase();
    app = await createTestApp({ databaseUrl: database.url });
    await app.listen(0);
    // Déclencheur de connexion (PostgreSQL 17) : seule l'ouverture est ralentie.
    await admin(`CREATE FUNCTION public.slow_login() RETURNS event_trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF session_user = 'catalog_user' THEN PERFORM pg_sleep(${OPENING_SECONDS}); END IF;
      END $$`);
    await admin(`CREATE EVENT TRIGGER slow_login ON login EXECUTE FUNCTION public.slow_login()`);
    await admin(`ALTER EVENT TRIGGER slow_login ENABLE ALWAYS`);
  }, CONTAINER_TIMEOUT);

  afterAll(async () => {
    await app?.close();
    await database?.container.stop();
  });

  beforeEach(async () => {
    await admin(`ALTER EVENT TRIGGER slow_login DISABLE`);
    await resetCatalog(app);
    const seed = new Seed(app);
    shop = await seed.shop(SELLER['x-user-id']);
    category = await seed.category('Posters');
    await admin(`ALTER EVENT TRIGGER slow_login ENABLE ALWAYS`);
    // Pool vide : chaque soumission a besoin d'une nouvelle connexion.
    await admin(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity
      WHERE usename = 'catalog_user'`);
  });

  const submit = (idempotencyKey: string) =>
    timedFetch(app, '/articles', {
      method: 'POST',
      headers: {
        ...SELLER,
        'content-type': 'application/json',
        'idempotency-key': idempotencyKey,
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

  const count = async () => ({
    articles: await app.get(DataSource).getRepository(Article).count(),
    events: await app.get(DataSource).getRepository(OutboxEvent).count(),
  });

  it.each([
    ['de la même soumission (même clé)', () => Array<string>(5).fill(randomUUID()), 1],
    ['d’articles différents', () => Array.from({ length: 5 }, () => randomUUID()), 5],
  ])('5 envois simultanés %s aboutissent en moins de 5 s', async (name, keys, expected) => {
    const responses = await Promise.all(keys().map(submit));

    const slowest = Math.max(...responses.map(({ ms }) => ms));
    const statuses = responses.map(({ status }) => status);
    record('catalog-service', `Ouverture de ${OPENING_SECONDS} s : 5 envois ${name}`, {
      status: statuses.join(),
      ms: slowest,
    });
    expect(statuses).toEqual([201, 201, 201, 201, 201]);
    expect(slowest).toBeLessThan(5_000);
    expect(slowest).toBeGreaterThan(OPENING_SECONDS * 1_000);
    expect(new Set(responses.map(({ body }) => JSON.parse(body).id)).size).toBe(expected);
    expect(await count()).toEqual({ articles: expected, events: expected });
  });
});
