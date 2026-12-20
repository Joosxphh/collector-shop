import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { URLS } from './env';
import { tokenOf } from './support';

/** Catégorie propre à l'exécution, créée par l'administrateur par la gateway (US-03). */
export default async function globalSetup(): Promise<void> {
  const name = `Vinyles ${Date.now()}`;
  const response = await fetch(`${URLS.gateway}/api/catalog/categories`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${await tokenOf('admin')}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ name }),
  });
  if (response.status !== 201) {
    throw new Error(`Création de la catégorie : HTTP ${response.status} ${await response.text()}`);
  }
  const category = (await response.json()) as { id: string; name: string };
  writeFileSync(path.join(__dirname, '.category.json'), JSON.stringify(category));
}
