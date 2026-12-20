import { defineConfig, devices } from '@playwright/test';
import { SERVICES_ENV, URLS, WEB_ENV } from './e2e/env';

/**
 * Parcours de bout en bout : navigateur -> application web -> gateway Envoy (JWT) ->
 * services -> RabbitMQ -> services, avec le vrai Keycloak et le vrai realm.
 * Prérequis : ./e2e/stack.sh up, puis pnpm build (services et application).
 */
const service = (name: string, port: string) => ({
  command: 'node dist/main.js',
  cwd: `../${name}`,
  env: SERVICES_ENV,
  url: `http://localhost:${port}/health`,
  reuseExistingServer: false,
  timeout: 60_000,
  stdout: 'ignore' as const,
  stderr: 'pipe' as const,
});

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.e2e.ts',
  // Les parcours partagent des comptes et des données : un seul navigateur à la fois.
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  globalSetup: './e2e/global-setup.ts',
  use: {
    baseURL: URLS.web,
    locale: 'fr-FR',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chrome', use: { ...devices['Desktop Chrome'], channel: 'chrome' } }],
  webServer: [
    service('catalog-service', SERVICES_ENV.CATALOG_SERVICE_PORT),
    service('moderation-service', SERVICES_ENV.MODERATION_SERVICE_PORT),
    service('notification-service', SERVICES_ENV.NOTIFICATION_SERVICE_PORT),
    {
      command: `pnpm exec next start --port ${new URL(URLS.web).port}`,
      env: { ...WEB_ENV, NODE_ENV: 'production' },
      url: URLS.web,
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
