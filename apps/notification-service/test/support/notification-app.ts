import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import { startCatalogDatabase } from './shared';

/** PostgreSQL jetable initialisé comme en développement (un rôle et un schéma par service). */
export async function startDatabase() {
  const { container, url: catalogUrl } = await startCatalogDatabase();
  const urlOf = (name: string) =>
    `postgresql://${name}_user:${name}_pwd@${container.getHost()}:${container.getPort()}/collector?schema=${name}`;
  return {
    container,
    catalogUrl,
    moderationUrl: urlOf('moderation'),
    notificationUrl: urlOf('notification'),
  };
}

export type Database = Awaited<ReturnType<typeof startDatabase>>;

export interface NotificationAppOptions {
  databaseUrl: string;
  /** URL AMQP ; absente, la messagerie est désactivée. */
  rabbitmqUrl?: string;
  /** Serveur SMTP ; absent, aucun email n'est envoyé. */
  smtp?: { host: string; port: number };
  /** Essais avant l'abandon d'un email (5 par défaut dans les tests). */
  emailMaxAttempts?: number;
}

function setEnv(name: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}

/** notification-service complet (AppModule, ValidationPipe, RolesGuard), migrations appliquées. */
export async function createNotificationApp(
  options: NotificationAppOptions,
): Promise<INestApplication> {
  setEnv('NOTIFICATION_DATABASE_URL', options.databaseUrl);
  setEnv('RABBITMQ_URL', options.rabbitmqUrl);
  setEnv('SMTP_HOST', options.smtp?.host);
  setEnv('SMTP_PORT', options.smtp?.port.toString());
  // Délais courts : les tests observent les nouveaux essais sans attendre.
  setEnv('AMQP_RECONNECT_DELAY_MS', '300');
  setEnv('CONSUMER_RETRY_DELAY_MS', '200');
  setEnv('EMAIL_POLL_INTERVAL_MS', '200');
  setEnv('EMAIL_RETRY_DELAY_MS', '100');
  setEnv('EMAIL_MAX_ATTEMPTS', String(options.emailMaxAttempts ?? 5));

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = configureApp(moduleRef.createNestApplication());
  await app.init();
  return app;
}

export async function resetNotifications(app: INestApplication): Promise<void> {
  const dataSource = app.get(DataSource);
  const tables = dataSource.entityMetadatas.map((meta) => `"notification"."${meta.tableName}"`);
  await dataSource.query(`TRUNCATE ${tables.join(', ')} CASCADE`);
}
