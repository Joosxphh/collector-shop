import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';

const envoyRoles = (roles: string[]) => Buffer.from(JSON.stringify(roles)).toString('base64');

describe('POST /categories (intégration)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('répond 401 sans en-têtes d’identité', async () => {
    await request(app.getHttpServer()).post('/categories').send({ name: 'Monnaies' }).expect(401);
  });

  it('répond 403 pour un vendeur', async () => {
    await request(app.getHttpServer())
      .post('/categories')
      .set('x-user-id', 'vendeur-id')
      .set('x-user-roles', envoyRoles(['acheteur', 'vendeur']))
      .send({ name: 'Monnaies' })
      .expect(403);
  });

  it('crée la catégorie pour un admin (201)', async () => {
    const response = await request(app.getHttpServer())
      .post('/categories')
      .set('x-user-id', 'admin-id')
      .set('x-user-roles', envoyRoles(['admin']))
      .send({ name: ' Monnaies ' })
      .expect(201);

    expect(response.body).toEqual({
      id: expect.any(String),
      name: 'Monnaies',
      createdBy: 'admin-id',
    });
  });

  it('répond 400 si le nom manque', async () => {
    await request(app.getHttpServer())
      .post('/categories')
      .set('x-user-id', 'admin-id')
      .set('x-user-roles', envoyRoles(['admin']))
      .send({})
      .expect(400);
  });

  it('laisse /health public', async () => {
    await request(app.getHttpServer()).get('/health').expect(200);
  });
});
