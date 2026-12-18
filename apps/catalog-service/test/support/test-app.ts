import type { INestApplication } from '@nestjs/common';
import { Test, type TestingModuleBuilder } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';

export interface TestAppOptions {
  databaseUrl: string;
  /** URL AMQP ; absente, la messagerie est désactivée (outbox conservée). */
  rabbitmqUrl?: string;
  /** Personnalisation du module (remplacement de providers). */
  customize?: (builder: TestingModuleBuilder) => TestingModuleBuilder;
}

/** Application complète (AppModule, ValidationPipe, RolesGuard), migrations appliquées. */
export async function createTestApp(options: TestAppOptions): Promise<INestApplication> {
  process.env.CATALOG_DATABASE_URL = options.databaseUrl;
  process.env.CATALOG_DB_MIGRATIONS_RUN = 'true';
  if (options.rabbitmqUrl) {
    process.env.RABBITMQ_URL = options.rabbitmqUrl;
  } else {
    delete process.env.RABBITMQ_URL;
  }
  // Délais courts : les tests observent le relais et les reconnexions sans attendre.
  process.env.OUTBOX_POLL_INTERVAL_MS = '200';
  process.env.OUTBOX_RETRY_DELAY_MS = '300';
  process.env.AMQP_RECONNECT_DELAY_MS = '300';
  process.env.CONSUMER_RETRY_DELAY_MS = '200';

  let builder = Test.createTestingModule({ imports: [AppModule] });
  if (options.customize) {
    builder = options.customize(builder);
  }
  const app = configureApp((await builder.compile()).createNestApplication());
  await app.init();
  return app;
}

/** Vide les tables du catalogue entre deux scénarios. */
export async function resetCatalog(app: INestApplication): Promise<void> {
  const dataSource = app.get(DataSource);
  const tables = dataSource.entityMetadatas.map((meta) => `"catalog"."${meta.tableName}"`);
  await dataSource.query(`TRUNCATE ${tables.join(', ')} CASCADE`);
}

/** Démarrage d'un conteneur (téléchargement d'image compris). */
export const CONTAINER_TIMEOUT = 180_000;
