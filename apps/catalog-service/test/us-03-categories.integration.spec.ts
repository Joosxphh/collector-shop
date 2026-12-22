import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { type CatalogDatabase, startCatalogDatabase } from './support/catalog-database';
import { ADMIN, BUYER, SELLER } from './support/identity';
import { CONTAINER_TIMEOUT, createTestApp, resetCatalog } from './support/test-app';

/** US-03 (COL-11) : Gérer les catégories (admin). */
describe('US-03 : Gérer les catégories', () => {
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

  it('US-03 Création par l’admin', async () => {
    // Étant donné un utilisateur avec le rôle "admin"
    // Quand il crée la catégorie "Baskets édition limitée"
    const created = await http()
      .post('/categories')
      .set(ADMIN)
      .send({ name: 'Baskets édition limitée' })
      .expect(201);
    expect(created.body).toEqual({
      id: expect.any(String),
      name: 'Baskets édition limitée',
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
    });

    // Alors la catégorie apparaît dans le catalogue public (sans identité)
    const catalog = await http().get('/categories').expect(200);
    expect(catalog.body).toEqual([
      expect.objectContaining({ id: created.body.id, name: 'Baskets édition limitée' }),
    ]);
  });

  it('US-03 Création refusée à un vendeur', async () => {
    // Étant donné un utilisateur avec le rôle "vendeur" mais pas "admin"
    // Quand il appelle POST /categories, alors l'API répond 403
    await http().post('/categories').set(SELLER).send({ name: 'Figurines' }).expect(403);
    await http().get('/categories').expect(200, []);
  });

  describe('compléments', () => {
    it('refuse la création à un acheteur (403) et sans identité (401)', async () => {
      await http().post('/categories').set(BUYER).send({ name: 'Figurines' }).expect(403);
      await http().post('/categories').send({ name: 'Figurines' }).expect(401);
    });

    it('renvoie 400 si le nom manque ou est vide, et refuse les champs inconnus', async () => {
      const missing = await http().post('/categories').set(ADMIN).send({}).expect(400);
      expect(JSON.stringify(missing.body.message)).toContain('name');
      await http().post('/categories').set(ADMIN).send({ name: '   ' }).expect(400);
      await http().post('/categories').set(ADMIN).send({ name: 'A', slug: 'a' }).expect(400);
    });

    it('renvoie 409 pour un nom déjà utilisé', async () => {
      await http().post('/categories').set(ADMIN).send({ name: 'Figurines' }).expect(201);
      await http().post('/categories').set(ADMIN).send({ name: ' Figurines ' }).expect(409);
    });

    it('permet à l’admin de renommer une catégorie (PATCH)', async () => {
      const { body } = await http().post('/categories').set(ADMIN).send({ name: 'Figurine' });
      const updated = await http()
        .patch(`/categories/${body.id}`)
        .set(ADMIN)
        .send({ name: 'Figurines' })
        .expect(200);
      expect(updated.body.name).toBe('Figurines');
      await http().get('/categories').expect(200, [updated.body]);
    });

    it('refuse le PATCH à un vendeur (403), 404 si absente, 409 si doublon', async () => {
      const { body: a } = await http().post('/categories').set(ADMIN).send({ name: 'Monnaies' });
      await http().post('/categories').set(ADMIN).send({ name: 'Timbres' });

      await http().patch(`/categories/${a.id}`).set(SELLER).send({ name: 'X' }).expect(403);
      await http()
        .patch('/categories/0f8b8d5e-1c1a-4a8e-9a57-2b8c3f0e9d11')
        .set(ADMIN)
        .send({ name: 'X' })
        .expect(404);
      await http().patch(`/categories/${a.id}`).set(ADMIN).send({ name: 'Timbres' }).expect(409);
      await http().patch('/categories/pas-un-uuid').set(ADMIN).send({ name: 'X' }).expect(400);
    });

    it('liste les catégories par ordre alphabétique', async () => {
      for (const name of ['Timbres', 'Cartes', 'Monnaies']) {
        await http().post('/categories').set(ADMIN).send({ name });
      }
      const { body } = await http().get('/categories').expect(200);
      expect(body.map((c: { name: string }) => c.name)).toEqual(['Cartes', 'Monnaies', 'Timbres']);
    });
  });
});
