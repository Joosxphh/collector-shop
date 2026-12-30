import { OutboxEvent } from '@collector/messaging';
import type { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { Category } from '../../src/categories/category.entity';
import type { Shop } from '../../src/shops/shop.entity';
import { type CatalogDatabase, startCatalogDatabase } from '../support/catalog-database';
import { EventBus } from '../support/event-bus';
import { eventually } from '../support/eventually';
import { SELLER } from '../support/identity';
import { Seed } from '../support/seed';
import { CONTAINER_TIMEOUT, createTestApp, resetCatalog } from '../support/test-app';
import { FaultInjector, type FaultyLink, record, timedFetch } from '../support/toxiproxy';

/** COL-35 : soumission d'articles pendant une coupure de RabbitMQ (outbox, ADR 0012). */
describe('Résilience : RabbitMQ coupé (catalog-service)', () => {
  let database: CatalogDatabase;
  let bus: EventBus;
  let faults: FaultInjector;
  let link: FaultyLink;
  let app: INestApplication;
  let shop: Shop;
  let category: Category;

  beforeAll(async () => {
    [database, bus, faults] = await Promise.all([
      startCatalogDatabase(),
      EventBus.start(),
      FaultInjector.start(),
    ]);
    link = await faults.link('rabbitmq', bus.address);
    app = await createTestApp({ databaseUrl: database.url, rabbitmqUrl: link.through(bus.url) });
    await app.listen(0);
  }, CONTAINER_TIMEOUT);

  afterAll(async () => {
    await app?.close();
    await Promise.all([database?.container.stop(), bus?.stop(), faults?.stop()]);
  });

  beforeEach(async () => {
    await resetCatalog(app);
    await bus.clear();
    const seed = new Seed(app);
    shop = await seed.shop(SELLER['x-user-id']);
    category = await seed.category('Posters');
    // Connexion établie et utilisée avant la panne.
    const { id } = await submit();
    await bus.waitFor('article.submitted', (e) => e.payload.articleId === id, 20_000);
  });

  afterEach(() => link.heal());

  const outbox = () => app.get(DataSource).getRepository(OutboxEvent);

  async function submit(): Promise<{ id: string; status: number | null; ms: number }> {
    const { status, ms, body } = await timedFetch(app, '/articles', {
      method: 'POST',
      headers: { ...SELLER, 'content-type': 'application/json' },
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
    return { id: status === 201 ? JSON.parse(body).id : '', status, ms };
  }

  /** Chaque article soumis a son événement, publié par le service et reçu par le broker. */
  async function expectNothingLost(ids: string[]): Promise<void> {
    for (const id of ids) {
      await bus.waitFor('article.submitted', (e) => e.payload.articleId === id, 10_000);
    }
    const rows = await eventually(
      () => outbox().find(),
      (all) => all.every(({ publishedAt }) => publishedAt !== null),
    );
    const received = new Set(bus.received.map(({ eventId }) => eventId));
    expect(rows.filter(({ id }) => !received.has(id))).toEqual([]);
  }

  it('accepte les soumissions (201) pendant la coupure et publie au retour du broker', async () => {
    await link.cut();

    const submissions = [];
    for (let n = 0; n < 5; n++) {
      submissions.push(await submit());
    }

    expect(submissions.map(({ status }) => status)).toEqual([201, 201, 201, 201, 201]);
    const slowest = Math.max(...submissions.map(({ ms }) => ms));
    record('catalog-service', 'RabbitMQ coupé : POST /articles', { status: 201, ms: slowest });
    expect(slowest).toBeLessThan(2_000);
    // Le relais a bien rencontré la panne : les événements attendent dans l'outbox.
    const pending = await eventually(
      () => outbox().find(),
      (rows) => rows.some(({ attempts, publishedAt }) => attempts >= 1 && publishedAt === null),
    );
    expect(pending.filter(({ publishedAt }) => publishedAt === null)).toHaveLength(5);

    const start = Date.now();
    await link.heal();

    await expectNothingLost(submissions.map(({ id }) => id));
    record('catalog-service', 'RabbitMQ coupé : publication au retour du broker', {
      ms: Date.now() - start,
    });
  });

  it('ne perd aucun événement si la connexion tombe pendant les publications', async () => {
    const submissions = Array.from({ length: 20 }, () => submit());
    await link.cut();
    await Promise.all(submissions.slice(0, 10));
    await link.heal();
    await link.dropConnections();

    const results = await Promise.all(submissions);
    expect(results.every(({ status }) => status === 201)).toBe(true);
    await expectNothingLost(results.map(({ id }) => id));
  });
});
