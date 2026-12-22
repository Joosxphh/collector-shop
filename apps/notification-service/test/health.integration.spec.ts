import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { createNotificationApp, type Database, startDatabase } from './support/notification-app';
import { CONTAINER_TIMEOUT } from './support/shared';

describe('notification-service : santé et schéma', () => {
  let database: Database;
  let app: INestApplication;

  beforeAll(async () => {
    database = await startDatabase();
    app = await createNotificationApp({ databaseUrl: database.notificationUrl });
  }, CONTAINER_TIMEOUT);

  afterAll(async () => {
    await app?.close();
    await database?.container.stop();
  });

  it('GET /health répond 200 avec le statut du service', async () => {
    const response = await request(app.getHttpServer())
      .get('/health')
      .expect(200)
      .expect('Content-Type', /json/);

    expect(response.body).toEqual({
      status: 'ok',
      service: 'notification-service',
      timestamp: expect.any(String),
    });
  });

  it('les migrations créent un schéma conforme aux entités, et sont réversibles', async () => {
    const dataSource = app.get(DataSource);
    const pending = await dataSource.driver.createSchemaBuilder().log();
    expect(pending.upQueries.map(({ query }) => query)).toEqual([]);

    const count = dataSource.migrations.length;
    for (let n = 0; n < count; n++) {
      await dataSource.undoLastMigration();
    }
    expect(await dataSource.runMigrations()).toHaveLength(count);
  });
});
