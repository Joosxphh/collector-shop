// Tests de résilience, pannes injectées par Toxiproxy (COL-35) : docs/tests/resilience.md.
//
//   pnpm test:resilience                     # Docker requis
//   pnpm test:resilience catalog-service     # un seul service
//
// Configuration à part des autres tests d'intégration, dont ils reprennent les outils
// (test/support) : trop longs pour chaque pull request, ils tournent dans l'étage de nuit.
import { fileURLToPath } from 'node:url';

const rootDir = fileURLToPath(new URL('../..', import.meta.url));
const SERVICES = ['catalog-service', 'moderation-service', 'notification-service'];

/** @type {import('jest').Config} */
export default {
  rootDir,
  testTimeout: 90_000,
  // Un PostgreSQL, un RabbitMQ et un Toxiproxy par fichier de test.
  maxWorkers: 3,
  projects: SERVICES.map((service) => ({
    displayName: service,
    rootDir,
    roots: [`<rootDir>/apps/${service}/test/resilience`],
    moduleFileExtensions: ['js', 'json', 'ts'],
    testRegex: '\\.resilience\\.ts$',
    transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: `apps/${service}/tsconfig.json` }] },
    testEnvironment: 'node',
  })),
};
