import { databaseTimeouts } from '@collector/database';
import type { DataSourceOptions } from 'typeorm';
import { Email } from '../emails/email.entity';
import { Notification } from '../notifications/notification.entity';
import { ProcessedEvent } from '../notifications/processed-event.entity';
import { FollowedArticle } from '../subscriptions/followed-article.entity';
import { Interest } from '../subscriptions/interest.entity';
import { Subscriber } from '../subscriptions/subscriber.entity';
import { NOTIFICATION_MIGRATIONS } from './migrations';

const DEFAULT_SCHEMA = 'notification';

/**
 * Options TypeORM du notification-service, lues dans l'environnement (mêmes conventions que les
 * autres services) :
 * - NOTIFICATION_DATABASE_URL (obligatoire), avec un paramètre « schema » facultatif ;
 * - NOTIFICATION_DB_MIGRATIONS_RUN : « false » pour ne pas migrer au démarrage.
 */
export function notificationDataSourceOptions(
  env: NodeJS.ProcessEnv = process.env,
): DataSourceOptions {
  if (!env.NOTIFICATION_DATABASE_URL) {
    throw new Error('Variable NOTIFICATION_DATABASE_URL manquante (voir .env.example)');
  }
  const url = new URL(env.NOTIFICATION_DATABASE_URL);
  const schema = url.searchParams.get('schema') ?? DEFAULT_SCHEMA;
  // Paramètre propre à notre convention : le pilote pg ne le connaît pas.
  url.searchParams.delete('schema');

  return {
    type: 'postgres',
    url: url.toString(),
    schema,
    entities: [Subscriber, Interest, FollowedArticle, Notification, Email, ProcessedEvent],
    migrations: NOTIFICATION_MIGRATIONS,
    migrationsTableName: 'typeorm_migrations',
    migrationsRun: env.NOTIFICATION_DB_MIGRATIONS_RUN !== 'false',
    synchronize: false,
    installExtensions: false,
    ...databaseTimeouts(),
    logging: ['error', 'warn', 'migration'],
  };
}
