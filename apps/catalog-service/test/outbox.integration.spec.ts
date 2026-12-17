import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { OutboxEvent } from '../src/outbox/outbox-event.entity';
import type { Category } from '../src/categories/category.entity';
import type { Shop } from '../src/shops/shop.entity';
import { type CatalogDatabase, startCatalogDatabase } from './support/catalog-database';
import { EventBus } from './support/event-bus';
import { SELLER } from './support/identity';
import { Seed } from './support/seed';
import { CONTAINER_TIMEOUT, createTestApp, resetCatalog } from './support/test-app';

/** ADR 0012 (COL-14) : publication fiable des événements par l'outbox. */
describe('Outbox : publication fiable des événements', () => {
  let database: CatalogDatabase;
  let bus: EventBus;
  let app: INestApplication;
  let seed: Seed;
  let shop: Shop;
  let category: Category;

  beforeAll(async () => {
    [database, bus] = await Promise.all([startCatalogDatabase(), EventBus.start()]);
    app = await createTestApp({ databaseUrl: database.url, rabbitmqUrl: bus.url });
    seed = new Seed(app);
  }, CONTAINER_TIMEOUT);

  afterAll(async () => {
    await app?.close();
    await Promise.all([database?.container.stop(), bus?.stop()]);
  });

  beforeEach(async () => {
    await resetCatalog(app);
    await bus.clear();
    shop = await seed.shop(SELLER['x-user-id'], 'Posters dédicacés');
    category = await seed.category('Posters');
  });

  const http = () => request(app.getHttpServer());
  const outbox = () => app.get(DataSource).getRepository(OutboxEvent);

  const submit = () =>
    http()
      .post('/articles')
      .set(SELLER)
      .send({
        shopId: shop.id,
        categoryId: category.id,
        title: 'Affiche originale signée',
        description: 'Affiche de concert signée par le groupe, très bon état.',
        priceCents: 12_000,
        shippingCents: 800,
        photoUrls: ['https://images.collector.test/affiche.jpg'],
      })
      .expect(201);

  /** Attend qu'une condition sur la base soit vraie. */
  async function eventually<T>(read: () => Promise<T>, accept: (value: T) => boolean) {
    const deadline = Date.now() + 15_000;
    for (;;) {
      const value = await read();
      if (accept(value)) {
        return value;
      }
      if (Date.now() > deadline) {
        throw new Error(`Condition non atteinte, dernière valeur : ${JSON.stringify(value)}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  it('enregistre l’événement avec l’article, puis le marque envoyé après confirmation', async () => {
    const { body } = await submit();

    const event = await bus.waitFor('article.submitted', (e) => e.payload.articleId === body.id);
    const row = await eventually(
      () => outbox().findOneByOrFail({ id: event.eventId }),
      (r) => r.publishedAt !== null,
    );
    expect(row).toMatchObject({ type: 'article.submitted', attempts: 1, lastError: null });
    expect(row.envelope).toEqual(event);
  });

  it(
    'US-06 RabbitMQ arrêté pendant la soumission : l’événement part au redémarrage, une seule fois',
    async () => {
      // Étant donné un broker arrêté
      await bus.stopBroker();

      // Quand un vendeur soumet un article
      const { body } = await submit();

      // Alors la soumission réussit et l'événement attend dans l'outbox,
      // le relais ayant déjà échoué au moins une fois
      const pending = await eventually(
        () => outbox().findOneByOrFail({ type: 'article.submitted' }),
        (row) => row.attempts >= 1,
      );
      expect(pending.publishedAt).toBeNull();
      expect(pending.lastError).toEqual(expect.any(String));
      expect(pending.envelope.payload).toMatchObject({ articleId: body.id });

      // Quand le broker redémarre
      await bus.startBroker();

      // Alors l'événement est publié
      const event = await bus.waitFor(
        'article.submitted',
        (e) => e.payload.articleId === body.id,
        20_000,
      );
      expect(event.eventId).toBe(pending.id);
      await eventually(
        () => outbox().findOneByOrFail({ id: pending.id }),
        (row) => row.publishedAt !== null,
      );

      // Et une seule fois
      const all = await bus.settle(2_000);
      expect(all.filter((e) => e.eventId === pending.id)).toHaveLength(1);
      expect(await outbox().count()).toBe(1);
    },
    CONTAINER_TIMEOUT,
  );

  it(
    'publie dans l’ordre d’enregistrement les événements accumulés pendant une panne',
    async () => {
      await bus.stopBroker();
      const ids: string[] = [];
      for (let n = 0; n < 3; n++) {
        ids.push((await submit()).body.id);
      }
      await bus.startBroker();

      for (const id of ids) {
        await bus.waitFor('article.submitted', (e) => e.payload.articleId === id, 20_000);
      }
      const order = (await bus.settle(1_000))
        .filter((e) => e.type === 'article.submitted')
        .map((e) => (e.payload as { articleId: string }).articleId);
      expect(order).toEqual(ids);
    },
    CONTAINER_TIMEOUT,
  );
});
