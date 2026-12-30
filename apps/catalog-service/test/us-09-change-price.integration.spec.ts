import { MODERATION_PRICE_CHANGES_QUEUE } from '@collector/contracts';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { ArticleStatus } from '../src/articles/article-status';
import type { Article } from '../src/articles/article.entity';
import { PriceHistory } from '../src/articles/price-history.entity';
import type { Category } from '../src/categories/category.entity';
import type { Shop } from '../src/shops/shop.entity';
import { type CatalogDatabase, startCatalogDatabase } from './support/catalog-database';
import { EventBus } from './support/event-bus';
import { BUYER, OTHER_SELLER, SELLER } from './support/identity';
import { Seed } from './support/seed';
import { CONTAINER_TIMEOUT, createTestApp, resetCatalog } from './support/test-app';

/** US-09 (COL-17) : Modifier le prix (PostgreSQL et RabbitMQ réels). */
describe('US-09 : Modifier le prix et alerter la fraude (catalog-service)', () => {
  let database: CatalogDatabase;
  let bus: EventBus;
  let app: INestApplication;
  let seed: Seed;
  let shop: Shop;
  let category: Category;
  let article: Article;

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
    shop = await seed.shop(SELLER['x-user-id'], 'Figurines');
    category = await seed.category('Figurines');
    // Étant donné un article publié à 120 € (prix initial historisé à la soumission)
    article = await seed.article(shop, category, {
      title: 'Figurine Star Wars 1978',
      priceCents: 12_000,
    });
    await prices().insert({
      id: article.id,
      articleId: article.id,
      priceCents: 12_000,
      shippingCents: 800,
    });
  });

  const prices = () => app.get(DataSource).getRepository(PriceHistory);
  const history = () => prices().find({ order: { changedAt: 'ASC' } });
  const changePrice = (identity: Record<string, string>, priceCents: unknown, id = article.id) =>
    request(app.getHttpServer()).patch(`/articles/${id}/price`).set(identity).send({ priceCents });

  it('US-09 Changement de prix historisé et diffusé', async () => {
    // Quand son vendeur passe le prix à 95 €
    const { body } = await changePrice(SELLER, 9_500).expect(200);
    expect(body).toMatchObject({ id: article.id, priceCents: 9_500, status: 'PUBLIE' });

    // Alors l'ancien et le nouveau prix sont historisés avec la date
    expect(await history()).toEqual([
      expect.objectContaining({ priceCents: 12_000, changedAt: expect.any(Date) }),
      expect.objectContaining({ priceCents: 9_500, changedAt: expect.any(Date) }),
    ]);
    const { body: published } = await request(app.getHttpServer())
      .get(`/articles/${article.id}`)
      .expect(200);
    expect(published.priceCents).toBe(9_500);

    // Et l'événement article.price_changed est publié
    expect(await bus.waitFor('article.price_changed')).toMatchObject({
      source: 'catalog-service',
      payload: {
        articleId: article.id,
        sellerId: SELLER['x-user-id'],
        title: 'Figurine Star Wars 1978',
        previousPrice: { amountInCents: 12_000, currency: 'EUR' },
        newPrice: { amountInCents: 9_500, currency: 'EUR' },
      },
    });
    // Et il attend moderation-service, même si ce dernier n'a jamais démarré
    expect(await bus.count(MODERATION_PRICE_CHANGES_QUEUE.name)).toBe(1);
  });

  it('US-09 Modification par un autre vendeur interdite', async () => {
    // Quand un vendeur modifie le prix d'un article qui ne lui appartient pas
    // Alors l'API répond 403
    await changePrice(OTHER_SELLER, 9_500).expect(403);

    expect(await history()).toHaveLength(1);
    expect(await bus.settle()).toEqual([]);
  });

  describe('compléments', () => {
    it('enchaîne des changements simultanés, chacun avec le bon prix précédent', async () => {
      await Promise.all([11_000, 10_000, 9_000].map((price) => changePrice(SELLER, price)));

      await bus.waitFor('article.price_changed', () => bus.received.length === 3);
      const changes = bus.received.map(
        ({ payload }) => payload as { previousPrice: Amount; newPrice: Amount },
      );
      // Chaque nouveau prix est l'ancien prix d'un autre changement, sauf le dernier.
      const { priceCents: final } = await app
        .get(DataSource)
        .getRepository('Article')
        .findOneByOrFail({ id: article.id });
      const previous = changes.map((change) => change.previousPrice.amountInCents);
      const next = changes.map((change) => change.newPrice.amountInCents);
      expect([...previous, final].sort()).toEqual([12_000, ...next].sort());
    });

    it('ne publie rien si le prix est identique', async () => {
      await changePrice(SELLER, 12_000).expect(200);
      expect(await history()).toHaveLength(1);
      expect(await bus.settle()).toEqual([]);
    });

    it('répond avec la boutique de l’article, pas celle d’un autre vendeur', async () => {
      await seed.shop(OTHER_SELLER['x-user-id'], 'Autre boutique');
      const own = await seed.shop(SELLER['x-user-id'], 'Seconde boutique');
      const second = await seed.article(own, category);

      const first = await changePrice(SELLER, 9_500).expect(200);
      expect(first.body.shopName).toBe('Figurines');
      const other = await changePrice(SELLER, 9_500, second.id).expect(200);
      expect(other.body.shopName).toBe('Seconde boutique');
    });

    it('refuse un article non publié (409) ou inconnu (404)', async () => {
      const pending = await seed.article(shop, category, { status: ArticleStatus.SOUMIS });
      await changePrice(SELLER, 9_500, pending.id).expect(409);
      await changePrice(SELLER, 9_500, '0f8b8d5e-1c1a-4a8e-9a57-2b8c3f0e9d11').expect(404);
    });

    it.each([0, -1, 95.5, '95', null, 100_000_001])('refuse le prix %p (400)', async (price) => {
      const { body } = await changePrice(SELLER, price).expect(400);
      expect(JSON.stringify(body.message)).toContain('priceCents');
    });

    it('réserve la modification aux vendeurs (403) et exige une identité (401)', async () => {
      await changePrice(BUYER, 9_500).expect(403);
      await changePrice({}, 9_500).expect(401);
    });
  });
});

interface Amount {
  amountInCents: number;
}
