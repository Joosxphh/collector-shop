import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { PriceHistory } from '../src/articles/price-history.entity';
import type { Category } from '../src/categories/category.entity';
import type { Shop } from '../src/shops/shop.entity';
import { type CatalogDatabase, startCatalogDatabase } from './support/catalog-database';
import { EventBus } from './support/event-bus';
import { BUYER, OTHER_SELLER, SELLER } from './support/identity';
import { Seed } from './support/seed';
import { CONTAINER_TIMEOUT, createTestApp, resetCatalog } from './support/test-app';

/** US-06 (COL-14) : Soumettre un article (PostgreSQL et RabbitMQ réels). */
describe('US-06 : Soumettre un article', () => {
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

  const completeArticle = () => ({
    shopId: shop.id,
    categoryId: category.id,
    title: 'Affiche originale signée',
    description:
      'Affiche de concert 1984, signée par le groupe, très bon état, sans pliure.'.padEnd(80, '.'),
    priceCents: 12_000,
    shippingCents: 800,
    photoUrls: [
      'https://images.collector.test/affiche-recto.jpg',
      'https://images.collector.test/affiche-verso.jpg',
    ],
  });

  it('US-06 Soumission complète', async () => {
    // Étant donné un vendeur connecté propriétaire d'une boutique
    // Quand il soumet un article avec 2 photos, une description de 80 caractères,
    // un prix de 120 € et 8 € de frais de port
    const article = completeArticle();
    expect(article.description).toHaveLength(80);
    const { body } = await http().post('/articles').set(SELLER).send(article).expect(201);

    // Alors l'article est enregistré au statut "SOUMIS"
    expect(body).toMatchObject({
      id: expect.any(String),
      status: 'SOUMIS',
      sellerId: SELLER['x-user-id'],
      shopId: shop.id,
      priceCents: 12_000,
      shippingCents: 800,
      currency: 'EUR',
      photoUrls: article.photoUrls,
      publishedAt: null,
    });
    // (non visible dans le catalogue public tant qu'il n'est pas publié)
    await http().get(`/articles/${body.id}`).expect(404);
    const history = await app.get(DataSource).getRepository(PriceHistory).findBy({
      articleId: body.id,
    });
    expect(history).toEqual([expect.objectContaining({ priceCents: 12_000, shippingCents: 800 })]);

    // Et l'événement "article.submitted" est publié sur RabbitMQ
    const event = await bus.waitFor('article.submitted');
    expect(event).toMatchObject({
      type: 'article.submitted',
      source: 'catalog-service',
      version: 1,
      payload: {
        articleId: body.id,
        sellerId: SELLER['x-user-id'],
        title: article.title,
        description: article.description,
        categoryId: category.id,
        photoUrls: article.photoUrls,
        price: { amountInCents: 12_000, currency: 'EUR' },
      },
    });
  });

  it('US-06 Champs obligatoires manquants', async () => {
    // Quand le vendeur soumet un article sans photo
    const withoutPhoto: Partial<ReturnType<typeof completeArticle>> = completeArticle();
    delete withoutPhoto.photoUrls;
    const { body } = await http().post('/articles').set(SELLER).send(withoutPhoto).expect(400);

    // Alors l'API répond 400 en nommant le champ manquant
    expect(JSON.stringify(body.message)).toContain('photoUrls');
    // Et aucun événement n'est publié
    expect(await bus.settle()).toEqual([]);
  });

  describe('compléments', () => {
    it('refuse avec 400 une liste de photos vide', async () => {
      const { body } = await http()
        .post('/articles')
        .set(SELLER)
        .send({ ...completeArticle(), photoUrls: [] })
        .expect(400);
      expect(JSON.stringify(body.message)).toContain('photoUrls');
    });

    it.each(['description', 'priceCents', 'shippingCents', 'title', 'shopId', 'categoryId'])(
      'nomme le champ obligatoire manquant : %s',
      async (field) => {
        const article: Record<string, unknown> = completeArticle();
        delete article[field];
        const { body } = await http().post('/articles').set(SELLER).send(article).expect(400);
        expect(JSON.stringify(body.message)).toContain(field);
      },
    );

    it('renvoie 403 si la boutique appartient à un autre vendeur, sans rien publier', async () => {
      await http().post('/articles').set(OTHER_SELLER).send(completeArticle()).expect(403);
      expect(await bus.settle()).toEqual([]);
    });

    it('renvoie 404 pour une boutique inconnue et 400 pour une catégorie inconnue', async () => {
      const unknown = '0f8b8d5e-1c1a-4a8e-9a57-2b8c3f0e9d11';
      await http()
        .post('/articles')
        .set(SELLER)
        .send({ ...completeArticle(), shopId: unknown })
        .expect(404);
      const { body } = await http()
        .post('/articles')
        .set(SELLER)
        .send({ ...completeArticle(), categoryId: unknown })
        .expect(400);
      expect(JSON.stringify(body.message)).toContain('categoryId');
    });

    it('réserve la soumission aux vendeurs (403) et exige une identité (401)', async () => {
      await http().post('/articles').set(BUYER).send(completeArticle()).expect(403);
      await http().post('/articles').send(completeArticle()).expect(401);
    });
  });
});
