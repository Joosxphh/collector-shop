import path from 'node:path';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';

/** Même image que docker-compose.yml. */
const POSTGRES_IMAGE = 'postgres:17-alpine';
const INIT_SQL = path.resolve(__dirname, '../../../../infra/docker/postgres/init.sql');

export interface CatalogDatabase {
  container: StartedPostgreSqlContainer;
  /** URL de connexion de catalog_user, au format de CATALOG_DATABASE_URL. */
  url: string;
}

/**
 * Démarre un PostgreSQL jetable initialisé avec le script réel de l'environnement de
 * développement (rôle catalog_user, schéma catalog, droits) : les tests utilisent les mêmes
 * droits restreints que le service.
 */
export async function startCatalogDatabase(): Promise<CatalogDatabase> {
  const container = await new PostgreSqlContainer(POSTGRES_IMAGE)
    .withDatabase('collector')
    .withUsername('collector')
    .withPassword('collector')
    .withCopyFilesToContainer([
      { source: INIT_SQL, target: '/docker-entrypoint-initdb.d/01-init.sql' },
    ])
    .start();
  const url = `postgresql://catalog_user:catalog_pwd@${container.getHost()}:${container.getPort()}/collector?schema=catalog`;
  return { container, url };
}
