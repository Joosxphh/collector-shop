import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { ArticleStatus } from '../src/articles/article-status';
import { type CatalogDatabase, startCatalogDatabase } from './support/catalog-database';
import { BUYER, OTHER_SELLER, SELLER } from './support/identity';
import { Seed } from './support/seed';
import { CONTAINER_TIMEOUT, createTestApp, resetCatalog } from './support/test-app';

/** Espace vendeur (application web) : ses articles, leur statut et les motifs de rejet. */
describe('GET /shops/mine/articles et fiche publique', () => {
  let database: CatalogDatabase;
  let app: INestApplication;
  let seed: Seed;

  beforeAll(async () => {
    database = await startCatalogDatabase();
    app = await createTestApp({ databaseUrl: database.url });
    seed = new Seed(app);
  }, CONTAINER_TIMEOUT);

  afterAll(async () => {
    await app?.close();
    await database?.container.stop();
  });

  beforeEach(() => resetCatalog(app));

  const http = () => request(app.getHttpServer());

  it('liste les articles du vendeur, tous statuts, avec les motifs de rejet', async () => {
    const category = await seed.category('Vinyles');
    const vintage = await seed.shop(SELLER['x-user-id'], 'Vintage 80s');
    const posters = await seed.shop(SELLER['x-user-id'], 'Posters');
    const other = await seed.shop(OTHER_SELLER['x-user-id'], 'Autre');
    await seed.article(vintage, category, { title: 'Publié', createdAt: new Date('2026-01-01') });
    await seed.article(posters, category, {
      title: 'Rejeté',
      status: ArticleStatus.REJETE,
      rejectionReasons: ['PHOTO_MANQUANTE'],
      createdAt: new Date('2026-02-01'),
    });
    await seed.article(other, category, { title: 'Autre vendeur' });

    const { body } = await http().get('/shops/mine/articles').set(SELLER).expect(200);
    expect(body).toMatchObject({ page: 1, limit: 20, total: 2, totalPages: 1 });
    expect(body.items).toEqual([
      expect.objectContaining({
        title: 'Rejeté',
        status: 'REJETE',
        rejectionReasons: ['PHOTO_MANQUANTE'],
        shopName: 'Posters',
      }),
      expect.objectContaining({ title: 'Publié', status: 'PUBLIE', rejectionReasons: [] }),
    ]);

    const filtered = await http()
      .get(`/shops/mine/articles?shopId=${vintage.id}`)
      .set(SELLER)
      .expect(200);
    expect(filtered.body.items.map((a: { title: string }) => a.title)).toEqual(['Publié']);
  });

  it('donne accès à tous les articles du vendeur, page par page', async () => {
    const category = await seed.category('Vinyles');
    const shop = await seed.shop(SELLER['x-user-id'], 'Vintage 80s');
    const ids: string[] = [];
    for (let n = 1; n <= 5; n++) {
      ids.push((await seed.article(shop, category, { title: `Vinyle ${n}` })).id);
    }

    const seen: string[] = [];
    for (const page of [1, 2, 3]) {
      const { body } = await http()
        .get('/shops/mine/articles')
        .query({ page, limit: 2 })
        .set(SELLER)
        .expect(200);
      seen.push(...body.items.map((a: { id: string }) => a.id));
    }
    expect(seen).toHaveLength(5);
    expect(new Set(seen)).toEqual(new Set(ids));
  });

  it('réserve la liste aux vendeurs et contrôle les paramètres', async () => {
    await http().get('/shops/mine/articles').set(BUYER).expect(403);
    await http().get('/shops/mine/articles').expect(401);
    await http().get('/shops/mine/articles?shopId=x').set(SELLER).expect(400);
  });

  it('montre la boutique et le badge « Vendeur particulier » sur la fiche publique', async () => {
    const article = await seed.article(
      await seed.shop(SELLER['x-user-id'], 'Vintage 80s'),
      await seed.category('Vinyles'),
    );
    const { body } = await http().get(`/articles/${article.id}`).expect(200);
    expect(body).toMatchObject({ shopName: 'Vintage 80s', sellerBadge: 'Vendeur particulier' });
    const list = await http().get('/articles').expect(200);
    expect(list.body.items[0]).toMatchObject({ shopName: 'Vintage 80s' });
  });
});
