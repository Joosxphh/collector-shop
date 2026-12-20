import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const root = fileURLToPath(new URL('.', import.meta.url));

/** Tests unitaires du front : composants (jsdom), actions serveur et bibliothèques. */
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@/': root,
      // Hors de Next.js, le paquet « server-only » refuse d'être importé.
      'server-only': `${root}test/server-only.ts`,
    },
  },
  test: {
    environment: 'jsdom',
    include: ['**/*.spec.{ts,tsx}'],
    exclude: ['node_modules/**', '.next/**', 'e2e/**'],
    setupFiles: ['./test/setup.ts'],
    restoreMocks: true,
    unstubEnvs: true,
    coverage: {
      provider: 'v8',
      include: ['app/**', 'components/**', 'lib/**', 'proxy.ts'],
      exclude: ['**/*.spec.*'],
      // Chemins relatifs à la racine du dépôt, pour SonarCloud.
      reporter: ['text-summary', ['lcov', { projectRoot: '../..' }]],
    },
  },
});
