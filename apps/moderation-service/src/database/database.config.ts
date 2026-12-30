import { databaseTimeouts } from '@collector/database';
import { OutboxEvent } from '@collector/messaging';
import type { DataSourceOptions } from 'typeorm';
import { FraudAlert } from '../moderation/fraud-alert.entity';
import { ModerationDecision } from '../moderation/moderation-decision.entity';
import { ObservedPrice } from '../moderation/observed-price.entity';
import { PriceChange } from '../moderation/price-change.entity';
import { MODERATION_MIGRATIONS } from './migrations';

const DEFAULT_SCHEMA = 'moderation';

/**
 * Options TypeORM du moderation-service, lues dans l'environnement (mêmes conventions que
 * catalog-service) :
 * - MODERATION_DATABASE_URL (obligatoire), avec un paramètre « schema » facultatif ;
 * - MODERATION_DB_MIGRATIONS_RUN : « false » pour ne pas migrer au démarrage.
 */
export function moderationDataSourceOptions(
  env: NodeJS.ProcessEnv = process.env,
): DataSourceOptions {
  if (!env.MODERATION_DATABASE_URL) {
    throw new Error('Variable MODERATION_DATABASE_URL manquante (voir .env.example)');
  }
  const url = new URL(env.MODERATION_DATABASE_URL);
  const schema = url.searchParams.get('schema') ?? DEFAULT_SCHEMA;
  // Paramètre propre à notre convention : le pilote pg ne le connaît pas.
  url.searchParams.delete('schema');

  return {
    type: 'postgres',
    url: url.toString(),
    schema,
    entities: [ModerationDecision, PriceChange, FraudAlert, ObservedPrice, OutboxEvent],
    migrations: MODERATION_MIGRATIONS,
    migrationsTableName: 'typeorm_migrations',
    migrationsRun: env.MODERATION_DB_MIGRATIONS_RUN !== 'false',
    synchronize: false,
    installExtensions: false,
    ...databaseTimeouts(),
    logging: ['error', 'warn', 'migration'],
  };
}
