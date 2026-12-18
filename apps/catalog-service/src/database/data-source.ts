import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { catalogDataSourceOptions } from './database.config';

/**
 * Source de données pour la CLI TypeORM, utilisée sur le code compilé :
 *   pnpm --filter @collector/catalog-service build
 *   pnpm --filter @collector/catalog-service migration:run
 *   pnpm --filter @collector/catalog-service migration:generate src/database/migrations/<Nom>
 */
export default new DataSource(catalogDataSourceOptions());
