import { readFileSync } from 'node:fs';
import path from 'node:path';

/** Variables de e2e.env, partagées avec stack.sh. */
export const E2E_ENV: Record<string, string> = Object.fromEntries(
  readFileSync(path.join(__dirname, 'e2e.env'), 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => {
      const index = line.indexOf('=');
      return [line.slice(0, index), line.slice(index + 1)];
    }),
);

const port = (name: string) => E2E_ENV[name];

export const URLS = {
  web: `http://localhost:${port('WEB_PORT')}`,
  gateway: `http://localhost:${port('GATEWAY_PORT')}`,
  keycloak: `http://localhost:${port('KEYCLOAK_PORT')}`,
  issuer: `http://localhost:${port('KEYCLOAK_PORT')}/realms/collector`,
};

const database = (user: string, password: string, schema: string) =>
  `postgresql://${user}:${password}@localhost:${port('POSTGRES_PORT')}/collector?schema=${schema}`;

/** Environnement des services, comme .env.example mais sur les ports de la pile e2e. */
export const SERVICES_ENV: Record<string, string> = {
  NODE_ENV: 'production',
  RABBITMQ_URL: `amqp://collector:collector@localhost:${port('RABBITMQ_PORT')}`,
  RABBITMQ_EXCHANGE: 'collector.events',
  CATALOG_DATABASE_URL: database('catalog_user', 'catalog_pwd', 'catalog'),
  MODERATION_DATABASE_URL: database('moderation_user', 'moderation_pwd', 'moderation'),
  NOTIFICATION_DATABASE_URL: database('notification_user', 'notification_pwd', 'notification'),
  CATALOG_SERVICE_PORT: port('CATALOG_SERVICE_PORT'),
  MODERATION_SERVICE_PORT: port('MODERATION_SERVICE_PORT'),
  NOTIFICATION_SERVICE_PORT: port('NOTIFICATION_SERVICE_PORT'),
  KEYCLOAK_URL: URLS.keycloak,
  KEYCLOAK_CATALOG_CLIENT_SECRET: port('KEYCLOAK_CATALOG_CLIENT_SECRET'),
  KEYCLOAK_SELLER_ROLE_ID: '7c0e5a52-6f0b-4d0c-9a55-0f5b1c7d2e10',
  SMTP_HOST: 'localhost',
  SMTP_PORT: port('MAILPIT_SMTP_PORT'),
  OUTBOX_POLL_INTERVAL_MS: '500',
};

export const WEB_ENV: Record<string, string> = {
  APP_URL: URLS.web,
  GATEWAY_URL: URLS.gateway,
  KEYCLOAK_ISSUER: URLS.issuer,
  // Secret propre aux tests, sans valeur ailleurs.
  SESSION_SECRET: 'secret-de-session-des-tests-e2e-0123456789',
};
