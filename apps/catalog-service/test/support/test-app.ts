import type { INestApplication } from '@nestjs/common';
import { Test, type TestingModuleBuilder } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';

export interface TestAppOptions {
  databaseUrl: string;
  /** Personnalisation du module (remplacement de providers). */
  customize?: (builder: TestingModuleBuilder) => TestingModuleBuilder;
}

/** Application complète (AppModule, ValidationPipe, RolesGuard), migrations appliquées. */
export async function createTestApp(options: TestAppOptions): Promise<INestApplication> {
  process.env.CATALOG_DATABASE_URL = options.databaseUrl;
  process.env.CATALOG_DB_MIGRATIONS_RUN = 'true';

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
