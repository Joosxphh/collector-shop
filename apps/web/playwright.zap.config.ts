import { defineConfig } from '@playwright/test';
import base from './playwright.config';

/**
 * Scan OWASP ZAP baseline (tests/security/zap/baseline-ci.sh) : mêmes serveurs que les
 * parcours de bout en bout (services et application), sans navigateur.
 * Prérequis : ./e2e/stack.sh up, puis pnpm build ; Docker pour l'image de ZAP.
 */
export default defineConfig({
  ...base,
  testMatch: 'zap.scan.ts',
  retries: 0,
  timeout: 20 * 60_000,
  reporter: 'list',
  projects: [{ name: 'zap' }],
});
