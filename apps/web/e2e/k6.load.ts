import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { URLS } from './env';
import { tokenOf } from './support';

/** Version figée, la même que dans la documentation du script. */
const K6_IMAGE = 'grafana/k6:2.4.0';
const ROOT = path.join(__dirname, '../../..');
const CATALOG = `${URLS.gateway}/api/catalog`;

async function post(resource: string, token: string, body: object): Promise<{ id: string }> {
  const response = await fetch(`${CATALOG}/${resource}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': randomUUID(),
    },
    body: JSON.stringify(body),
  });
  expect(response.status, `POST /${resource}`).toBe(201);
  return (await response.json()) as { id: string };
}

test('charge du catalogue : p95 < 300 ms et moins de 1 % d’erreurs', async () => {
  // Une page complète du catalogue, publiée par le circuit normal (modération par RabbitMQ).
  const category = JSON.parse(readFileSync(path.join(__dirname, '.category.json'), 'utf8')) as {
    id: string;
  };
  const token = await tokenOf('vendeur');
  const shop = await post('shops', token, { name: `Charge ${Date.now()}` });
  for (let n = 1; n <= 12; n++) {
    await post('articles', token, {
      shopId: shop.id,
      categoryId: category.id,
      title: `Vinyle de collection ${n}`,
      description: 'Pressage original de 1977, pochette en très bon état, disque sans rayure.',
      priceCents: 2_000 + n * 100,
      shippingCents: 500,
      photoUrls: ['https://images.collector.test/vinyle.jpg'],
    });
  }
  await expect
    .poll(
      async () => {
        const response = await fetch(`${CATALOG}/articles?categoryId=${category.id}`);
        return ((await response.json()) as { total: number }).total;
      },
      { timeout: 60_000 },
    )
    .toBe(12);

  const reports = path.join(ROOT, 'reports/load');
  mkdirSync(reports, { recursive: true });
  const { status } = spawnSync(
    'docker',
    [
      ...['run', '--rm', '--network', 'host'],
      ...['--user', `${process.getuid?.() ?? 1000}:${process.getgid?.() ?? 1000}`],
      ...['-v', `${ROOT}/tests/load:/scripts:ro`, '-v', `${reports}:/reports`],
      ...['-e', `BASE_URL=${URLS.gateway}`, '-e', `WEB_URL=${URLS.web}`],
      ...[K6_IMAGE, 'run', '--summary-export', '/reports/k6.json', '/scripts/catalogue.js'],
    ],
    { stdio: 'inherit' },
  );
  // 99 : un seuil n'est pas tenu.
  expect(status, 'code de sortie de k6').toBe(0);
});
