import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createModerationApp, type Database, startDatabase } from './support/moderation-app';
import { CONTAINER_TIMEOUT } from './support/shared';

describe('GET /health (intégration)', () => {
  let database: Database;
  let app: INestApplication;

  beforeAll(async () => {
    database = await startDatabase();
    app = await createModerationApp(database.moderationUrl);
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
      service: 'moderation-service',
      timestamp: expect.any(String),
    });
  });
});
