import { defineConfig } from '@playwright/test';
import { URLS } from './e2e/env';
import base from './playwright.config';

/** Autant de processus web que de pods au minimum dans le cluster (chart Helm). */
const WEB_REPLICAS = 2;

const servers = [base.webServer ?? []].flat();

/**
 * Test de charge k6 du catalogue (tests/load/catalogue.js) sur la pile locale : mêmes serveurs
 * que les parcours de bout en bout (services et application), sans navigateur.
 * Prérequis : ./e2e/stack.sh up, puis pnpm build ; Docker pour l'image de k6.
 */
export default defineConfig({
  ...base,
  testMatch: 'k6.load.ts',
  retries: 0,
  timeout: 15 * 60_000,
  reporter: 'list',
  projects: [{ name: 'k6' }],
  webServer: servers.map((server) =>
    server.url === URLS.web
      ? {
          ...server,
          command: `node e2e/web-replicas.mjs ${WEB_REPLICAS} ${new URL(URLS.web).port}`,
          gracefulShutdown: { signal: 'SIGTERM' as const, timeout: 5_000 },
        }
      : server,
  ),
});
