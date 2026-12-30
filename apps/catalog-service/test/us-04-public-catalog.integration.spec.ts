import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { ArticleStatus } from '../src/articles/article-status';
import type { Category } from '../src/categories/category.entity';
import type { Shop } from '../src/shops/shop.entity';
import { type CatalogDatabase, startCatalogDatabase } from './support/catalog-database';
import { SELLER } from './support/identity';
import { Seed } from './support/seed';
import { CONTAINER_TIMEOUT, createTestApp, resetCatalog } from './support/test-app';

/** US-04 (COL-12) : Parcourir le catalogue sans compte. */
describe('US-04 : Parcourir le catalogue sans compte', () => {
  let database: CatalogDatabase;
  let app: INestApplication;
  let seed: Seed;
  let shop: Shop;
  let figurines: Category;
  let posters: Category;

  beforeAll(async () => {
    database = await startCatalogDatabase();
    app = await createTestApp({ databaseUrl: database.url });
    seed = new Seed(app);
  }, CONTAINER_TIMEOUT);

  afterAll(async () => {
    await app?.close();
    await database?.container.stop();
  });

  beforeEach(async () => {
    await resetCatalog(app);
    shop = await seed.shop(SELLER['x-user-id']);
    figurines = await seed.category('Figurines');
    posters = await seed.category('Posters');
  });

  // Aucun en-tête d'identité dans ce fichier : le visiteur n'est pas authentifié.
  const http = () => request(app.getHttpServer());

  it('US-04 Consultation publique', async () => {
    // Étant donné 3 articles publiés et 1 article en attente de modération
    const published = await Promise.all(
      [1, 2, 3].map((n) =>
        seed.article(shop, figurines, {
          title: `Figurine ${n}`,
          photoUrls: [`https://images.collector.test/figurine-${n}.jpg`],
        }),
      ),
    );
    const pending = await seed.article(shop, figurines, {
      title: 'En attente',
      status: ArticleStatus.SOUMIS,
    });

    // Quand un visiteur non authentifié consulte le catalogue
    const { body } = await http().get('/articles').expect(200);

    // Alors il voit les 3 articles publiés avec photo, prix et frais de port
    expect(body.total).toBe(3);
    expect(body.items.map((a: { id: string }) => a.id).sort()).toEqual(
      published.map((a) => a.id).sort(),
    );
    for (const article of body.items) {
      expect(article.photoUrls.length).toBeGreaterThanOrEqual(1);
      expect(article).toMatchObject({ priceCents: 12000, shippingCents: 800, currency: 'EUR' });
    }
    // Et il ne voit pas l'article en attente
    expect(body.items.map((a: { id: string }) => a.id)).not.toContain(pending.id);
  });

  it('US-04 Filtre par catégorie et pagination', async () => {
    for (let n = 1; n <= 25; n++) {
      await seed.article(shop, figurines, { title: `Figurine ${n}` });
    }
    for (let n = 1; n <= 3; n++) {
      await seed.article(shop, posters, { title: `Poster ${n}` });
    }

    // Quand le visiteur filtre sur la catégorie "Figurines"
    const page1 = await http().get('/articles').query({ categoryId: figurines.id }).expect(200);

    // Alors seuls les articles de cette catégorie sont renvoyés, 20 par page au maximum
    expect(page1.body).toMatchObject({ page: 1, limit: 20, total: 25, totalPages: 2 });
    expect(page1.body.items).toHaveLength(20);
    expect(
      page1.body.items.every((a: { categoryId: string }) => a.categoryId === figurines.id),
    ).toBe(true);

    const page2 = await http()
      .get('/articles')
      .query({ categoryId: figurines.id, page: 2 })
      .expect(200);
    expect(page2.body.items).toHaveLength(5);
    const ids = [...page1.body.items, ...page2.body.items].map((a: { id: string }) => a.id);
    expect(new Set(ids).size).toBe(25);

    // Au-delà de 20 par page : refusé.
    await http().get('/articles').query({ limit: 21 }).expect(400);
  });

  describe('compléments', () => {
    it('n’affiche aucun statut autre que PUBLIE', async () => {
      for (const status of [ArticleStatus.SOUMIS, ArticleStatus.EN_REVUE, ArticleStatus.REJETE]) {
        await seed.article(shop, figurines, { status });
      }
      await http().get('/articles').expect(200, {
        items: [],
        page: 1,
        limit: 20,
        total: 0,
        totalPages: 0,
      });
    });

    it('GET /articles/:id : 200 si publié, 404 sinon, 400 si identifiant invalide', async () => {
      const published = await seed.article(shop, figurines, { title: 'Publié' });
      const submitted = await seed.article(shop, figurines, { status: ArticleStatus.SOUMIS });

      const { body } = await http().get(`/articles/${published.id}`).expect(200);
      expect(body).toMatchObject({ id: published.id, title: 'Publié', currency: 'EUR' });
      expect(body).not.toHaveProperty('status');
      expect(body).not.toHaveProperty('sellerId');

      await http().get(`/articles/${submitted.id}`).expect(404);
      await http().get('/articles/0f8b8d5e-1c1a-4a8e-9a57-2b8c3f0e9d11').expect(404);
      await http().get('/articles/pas-un-uuid').expect(400);
    });

    it('valide les paramètres de pagination et de filtre', async () => {
      await http().get('/articles').query({ page: 0 }).expect(400);
      await http().get('/articles').query({ limit: 0 }).expect(400);
      await http().get('/articles').query({ page: 'abc' }).expect(400);
      await http().get('/articles').query({ categoryId: 'figurines' }).expect(400);
      await http().get('/articles').query({ inconnu: 1 }).expect(400);
    });

    it('trie du plus récemment publié au plus ancien', async () => {
      await seed.article(shop, figurines, { title: 'Ancien', publishedAt: new Date('2026-01-01') });
      await seed.article(shop, figurines, { title: 'Récent', publishedAt: new Date('2026-06-01') });
      const { body } = await http().get('/articles').expect(200);
      expect(body.items.map((a: { title: string }) => a.title)).toEqual(['Récent', 'Ancien']);
    });

    it('à date de publication égale, montre d’abord le dernier article créé', async () => {
      const publishedAt = new Date('2026-06-01');
      for (const [title, day] of [
        ['Créé en premier', '2026-01-01'],
        ['Créé en dernier', '2026-03-01'],
        ['Créé entre les deux', '2026-02-01'],
      ]) {
        await seed.article(shop, figurines, { title, publishedAt, createdAt: new Date(day) });
      }
      const { body } = await http().get('/articles').expect(200);
      expect(body.items.map((a: { title: string }) => a.title)).toEqual([
        'Créé en dernier',
        'Créé entre les deux',
        'Créé en premier',
      ]);
    });
  });
});
