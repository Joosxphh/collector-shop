import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { URLS } from './env';

test('scan OWASP ZAP baseline : aucune alerte High ni règle en échec', () => {
  const script = path.join(__dirname, '../../../tests/security/zap/baseline-ci.sh');
  const reports = path.join(__dirname, '../zap-report');
  const result = spawnSync('bash', [script, `${URLS.web}/`, reports], { stdio: 'inherit' });
  expect(result.status).toBe(0);
});
