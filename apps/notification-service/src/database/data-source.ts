import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { notificationDataSourceOptions } from './database.config';

/** Source de données pour la CLI TypeORM, utilisée sur le code compilé (pnpm migration:run). */
export default new DataSource(notificationDataSourceOptions());
