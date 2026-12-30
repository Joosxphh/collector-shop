// Tests de contrat des événements (COL-34) : docs/tests/contrats.md.
//
//   pnpm test:contract            # consommateurs (écrivent pacts/), puis producteurs
//
// Configuration à part des tests unitaires et d'intégration : les consommateurs doivent passer
// avant les producteurs, tous services confondus. Aucun conteneur n'est nécessaire.

import { fileURLToPath } from 'node:url';

const rootDir = fileURLToPath(new URL('../..', import.meta.url));
const SERVICES = ['catalog-service', 'moderation-service', 'notification-service'];

/** @type {import('jest').Config} */
export default {
  rootDir,
  testTimeout: 30_000,
  projects: SERVICES.map((service) => ({
    displayName: service,
    rootDir,
    roots: [`<rootDir>/apps/${service}/test/contract`],
    moduleFileExtensions: ['js', 'json', 'ts'],
    testRegex: '\\.contract\\.ts$',
    transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: `apps/${service}/tsconfig.json` }] },
    testEnvironment: 'node',
  })),
};
