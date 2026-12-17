import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { type CatalogDatabase, startCatalogDatabase } from './support/catalog-database';
import { ADMIN, BUYER, OTHER_SELLER, SELLER } from './support/identity';
import { CONTAINER_TIMEOUT, createTestApp, resetCatalog } from './support/test-app';

/** US-05 (COL-13) : Créer une boutique. */
describe('US-05 : Créer une boutique', () => {
  let database: CatalogDatabase;
  let app: INestApplication;

  beforeAll(async () => {
    database = await startCatalogDatabase();
    app = await createTestApp({ databaseUrl: database.url });
  }, CONTAINER_TIMEOUT);

  afterAll(async () => {
    await app?.close();
    await database?.container.stop();
  });

  beforeEach(() => resetCatalog(app));

  const http = () => request(app.getHttpServer());

  it('US-05 Plusieurs boutiques', async () => {
    // Étant donné un vendeur possédant déjà la boutique "Vintage 80s"
    await http().post('/shops').set(SELLER).send({ name: 'Vintage 80s' }).expect(201);

    // Quand il crée la boutique "Posters dédicacés"
    const created = await http()
      .post('/shops')
      .set(SELLER)
      .send({ name: 'Posters dédicacés', description: 'Affiches signées' })
      .expect(201);
    expect(created.body).toEqual({
      id: expect.any(String),
      sellerId: SELLER['x-user-id'],
      name: 'Posters dédicacés',
      description: 'Affiches signées',
      badge: 'Vendeur particulier',
      createdAt: expect.any(String),
    });

    // Alors il possède 2 boutiques
    const mine = await http().get('/shops/mine').set(SELLER).expect(200);
    expect(mine.body.map((shop: { name: string }) => shop.name)).toEqual([
      'Vintage 80s',
      'Posters dédicacés',
    ]);
    // Et chaque boutique affiche le badge "Vendeur particulier"
    expect(mine.body.every((shop: { badge: string }) => shop.badge === 'Vendeur particulier')).toBe(
      true,
    );
  });

  describe('compléments', () => {
    it('ne liste que les boutiques du vendeur connecté', async () => {
      await http().post('/shops').set(SELLER).send({ name: 'Vintage 80s' }).expect(201);
      await http().post('/shops').set(OTHER_SELLER).send({ name: 'Monnaies' }).expect(201);

      const mine = await http().get('/shops/mine').set(OTHER_SELLER).expect(200);
      expect(mine.body).toEqual([expect.objectContaining({ name: 'Monnaies' })]);
    });

    it('réserve la création et la liste aux vendeurs (403), identité exigée (401)', async () => {
      await http().post('/shops').set(BUYER).send({ name: 'X' }).expect(403);
      await http().post('/shops').set(ADMIN).send({ name: 'X' }).expect(403);
      await http().get('/shops/mine').set(BUYER).expect(403);
      await http().get('/shops/mine').expect(401);
    });

    it('renvoie 400 sans nom et 409 pour un nom déjà utilisé par le même vendeur', async () => {
      const response = await http().post('/shops').set(SELLER).send({}).expect(400);
      expect(JSON.stringify(response.body.message)).toContain('name');

      await http().post('/shops').set(SELLER).send({ name: 'Vintage 80s' }).expect(201);
      await http().post('/shops').set(SELLER).send({ name: 'Vintage 80s' }).expect(409);
      // Un autre vendeur peut utiliser le même nom.
      await http().post('/shops').set(OTHER_SELLER).send({ name: 'Vintage 80s' }).expect(201);
    });
  });
});
