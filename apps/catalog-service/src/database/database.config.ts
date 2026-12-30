import { databaseTimeouts } from '@collector/database';
import type { DataSourceOptions } from 'typeorm';
import { CATALOG_ENTITIES } from './catalog.entities';
import { CATALOG_MIGRATIONS } from './migrations';

const DEFAULT_SCHEMA = 'catalog';

/**
 * Options TypeORM du catalog-service, lues dans l'environnement :
 * - CATALOG_DATABASE_URL (obligatoire) : postgresql://catalog_user:...@hôte:port/collector?schema=catalog ;
 *   le paramètre « schema » (facultatif, « catalog » par défaut) désigne le schéma PostgreSQL ;
 * - CATALOG_DB_MIGRATIONS_RUN : « false » pour ne pas appliquer les migrations au démarrage.
 *
 * Le schéma est créé par infra/docker/postgres/init.sql ; les tables le sont uniquement par
 * les migrations versionnées (synchronize désactivé).
 */
export function catalogDataSourceOptions(env: NodeJS.ProcessEnv = process.env): DataSourceOptions {
  const rawUrl = env.CATALOG_DATABASE_URL;
  if (!rawUrl) {
    throw new Error('Variable CATALOG_DATABASE_URL manquante (voir .env.example)');
  }
  const url = new URL(rawUrl);
  const schema = url.searchParams.get('schema') ?? DEFAULT_SCHEMA;
  // Paramètre propre à notre convention : le pilote pg ne le connaît pas.
  url.searchParams.delete('schema');

  return {
    type: 'postgres',
    url: url.toString(),
    schema,
    entities: CATALOG_ENTITIES,
    migrations: CATALOG_MIGRATIONS,
    migrationsTableName: 'typeorm_migrations',
    migrationsRun: env.CATALOG_DB_MIGRATIONS_RUN !== 'false',
    synchronize: false,
    // catalog_user n'a pas le droit de créer d'extension ; les UUID sont générés par l'application.
    installExtensions: false,
    ...databaseTimeouts(),
    logging: ['error', 'warn', 'migration'],
  };
}
