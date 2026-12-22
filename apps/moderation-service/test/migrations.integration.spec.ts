import { DataSource } from 'typeorm';
import { moderationDataSourceOptions } from '../src/database/database.config';
import { type Database, startDatabase } from './support/moderation-app';
import { CONTAINER_TIMEOUT } from './support/shared';

describe('Migrations du schéma moderation', () => {
  let database: Database;
  let dataSource: DataSource;

  beforeAll(async () => {
    database = await startDatabase();
    dataSource = new DataSource(
      moderationDataSourceOptions({ MODERATION_DATABASE_URL: database.moderationUrl }),
    );
    await dataSource.initialize();
  }, CONTAINER_TIMEOUT);

  afterAll(async () => {
    await dataSource?.destroy();
    await database?.container.stop();
  });

  it('créent un schéma conforme aux entités', async () => {
    const pending = await dataSource.driver.createSchemaBuilder().log();
    expect(pending.upQueries.map(({ query }) => query)).toEqual([]);
  });

  it('sont réversibles', async () => {
    const count = dataSource.migrations.length;
    for (let n = 0; n < count; n++) {
      await dataSource.undoLastMigration();
    }
    expect(await dataSource.runMigrations()).toHaveLength(count);
  });
});
