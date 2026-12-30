// Tests de mutation du code critique (COL-32) : docs/tests/mutation.md.
//
//   pnpm test:mutation              # tous les périmètres (Docker requis)
//   pnpm test:mutation:auth         # un seul : auth, rules, moderation, price, shops ou articles
//
// Seulement le code où une erreur coûterait cher : fraude non détectée, coordonnées publiées,
// action sur la boutique ou l'article d'un autre vendeur. Les périmètres sont indépendants :
// ils s'exécutent en parallèle, et chacun doit atteindre le seuil. La configuration est à la
// racine car les tests d'intégration de moderation-service utilisent ceux de catalog-service.

const SCOPES = {
  // RolesGuard et identité transmise par la gateway.
  auth: {
    root: 'packages/auth',
    mutate: [
      'packages/auth/src/**/*.ts',
      '!packages/auth/src/**/*.spec.ts',
      '!packages/auth/src/index.ts',
    ],
    tests: ['packages/auth/(src|test)/.*\\.spec\\.ts$'],
  },
  // Règles pures : tests unitaires et de propriétés, sans conteneur.
  rules: {
    root: 'apps/moderation-service',
    mutate: [
      'apps/moderation-service/src/moderation/moderation-rules.ts',
      'apps/moderation-service/src/moderation/personal-contact.ts',
      'apps/moderation-service/src/moderation/moderation.config.ts',
    ],
    tests: ['apps/moderation-service/src/moderation/.*\\.spec\\.ts$'],
    setup: ['apps/moderation-service/test/support/fixed-seed.ts'],
  },
  // Médiane (SQL), décision enregistrée et alerte de prix anormal.
  moderation: {
    root: 'apps/moderation-service',
    mutate: ['apps/moderation-service/src/moderation/moderation.service.ts'],
    tests: ['apps/moderation-service/test/(us-07|median)[^/]*\\.spec\\.ts$'],
    setup: ['apps/moderation-service/test/support/fixed-seed.ts'],
  },
  // Alerte de variation de prix.
  price: {
    root: 'apps/moderation-service',
    mutate: ['apps/moderation-service/src/moderation/price-changes.service.ts'],
    tests: ['apps/moderation-service/test/us-09[^/]*\\.spec\\.ts$'],
  },
  // Contrôle de propriété d'une boutique.
  shops: {
    root: 'apps/catalog-service',
    mutate: ['apps/catalog-service/src/shops/shops.service.ts'],
    tests: [
      'apps/catalog-service/src/shops/.*\\.spec\\.ts$',
      'apps/catalog-service/test/(us-05|us-06)[^/]*\\.spec\\.ts$',
    ],
  },
  // Contrôle de propriété d'un article, soumission et changement de prix.
  articles: {
    root: 'apps/catalog-service',
    mutate: ['apps/catalog-service/src/articles/articles.service.ts'],
    tests: [
      'apps/catalog-service/src/articles/.*\\.spec\\.ts$',
      'apps/catalog-service/test/(us-04|us-06|us-09|seller-articles)[^/]*\\.spec\\.ts$',
    ],
  },
};

const name = process.env.MUTATION_SCOPE;
const scope = SCOPES[name];
if (!scope) {
  throw new Error(`MUTATION_SCOPE doit valoir ${Object.keys(SCOPES).join(', ')}`);
}

/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
export default {
  packageManager: 'pnpm',
  plugins: ['@stryker-mutator/jest-runner', './tests/mutation/equivalent-mutants.mjs'],
  // Mutants équivalents, chacun avec sa justification.
  ignorers: ['equivalent-mutants'],
  testRunner: 'jest',
  coverageAnalysis: 'perTest',
  mutate: scope.mutate,

  jest: {
    projectType: 'custom',
    config: {
      rootDir: '.',
      roots: [`<rootDir>/${scope.root}`],
      moduleFileExtensions: ['js', 'json', 'ts'],
      // Tests unitaires, et tests d'intégration du code muté (requêtes SQL, verrous, 401/403).
      testRegex: scope.tests,
      transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: `${scope.root}/tsconfig.json` }] },
      setupFilesAfterEnv: (scope.setup ?? []).map((file) => `<rootDir>/${file}`),
      testSequencer: '<rootDir>/tests/mutation/unit-first.sequencer.mjs',
      testEnvironment: '<rootDir>/tests/mutation/fail-fast.environment.mjs',
      testTimeout: 30_000,
    },
  },

  // Le bac à sable n'a besoin ni de l'application web, ni de la documentation.
  ignorePatterns: [
    'apps/web',
    'apps/notification-service',
    'docs',
    'coverage',
    '.next',
    '.stryker-tmp',
    'reports',
  ],
  tempDirName: `.stryker-tmp/${name}`,

  reporters: ['clear-text', 'html', 'json'],
  clearTextReporter: { allowColor: false, logTests: false },
  htmlReporter: { fileName: `reports/mutation/${name}.html` },
  jsonReporter: { fileName: `reports/mutation/${name}.json` },

  thresholds: { high: 95, low: 85, break: 85 },
  // Chaque processus démarre ses propres conteneurs.
  concurrency: Number(process.env.MUTATION_CONCURRENCY ?? 2),
  timeoutMS: 30_000,
};
