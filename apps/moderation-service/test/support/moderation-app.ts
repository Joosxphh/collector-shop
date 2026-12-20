import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { AppModule } from '../../src/app.module';
import { startCatalogDatabase } from './shared';

/** PostgreSQL jetable initialisé comme en développement (un rôle et un schéma par service). */
export async function startDatabase() {
  const { container, url: catalogUrl } = await startCatalogDatabase();
  const moderationUrl = `postgresql://moderation_user:moderation_pwd@${container.getHost()}:${container.getPort()}/collector?schema=moderation`;
  return { container, catalogUrl, moderationUrl };
}

export type Database = Awaited<ReturnType<typeof startDatabase>>;

/** moderation-service complet, migrations appliquées ; sans URL AMQP, messagerie désactivée. */
export async function createModerationApp(
  databaseUrl: string,
  rabbitmqUrl?: string,
): Promise<INestApplication> {
  process.env.MODERATION_DATABASE_URL = databaseUrl;
  if (rabbitmqUrl) {
    process.env.RABBITMQ_URL = rabbitmqUrl;
  } else {
    delete process.env.RABBITMQ_URL;
  }
  // Délais courts : les tests observent le relais et les reconnexions sans attendre.
  process.env.OUTBOX_POLL_INTERVAL_MS = '200';
  process.env.OUTBOX_RETRY_DELAY_MS = '300';
  process.env.AMQP_RECONNECT_DELAY_MS = '300';
  process.env.CONSUMER_RETRY_DELAY_MS = '200';

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication();
  await app.init();
  return app;
}

export async function resetModeration(app: INestApplication): Promise<void> {
  const dataSource = app.get(DataSource);
  const tables = dataSource.entityMetadatas.map((meta) => `"moderation"."${meta.tableName}"`);
  await dataSource.query(`TRUNCATE ${tables.join(', ')} CASCADE`);
}
