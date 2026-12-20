import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { moderationDataSourceOptions } from './database.config';

/** Source de données pour la CLI TypeORM, utilisée sur le code compilé (pnpm migration:run). */
export default new DataSource(moderationDataSourceOptions());
