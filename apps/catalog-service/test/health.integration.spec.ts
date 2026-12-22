import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { type CatalogDatabase, startCatalogDatabase } from './support/catalog-database';
import { CONTAINER_TIMEOUT, createTestApp } from './support/test-app';

describe('GET /health (intégration)', () => {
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

  it('répond 200 avec le statut du service', async () => {
    const response = await request(app.getHttpServer())
      .get('/health')
      .expect(200)
      .expect('Content-Type', /json/);

    expect(response.body).toEqual({
      status: 'ok',
      service: 'catalog-service',
      timestamp: expect.any(String),
    });
  });
});
