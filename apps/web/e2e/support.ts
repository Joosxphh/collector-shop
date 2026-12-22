import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { URLS } from './env';

export const PASSWORD = 'Collection-2026!';

/** Jeton d'un compte du realm (client de test, grant password). */
export async function tokenOf(username: string, password = username): Promise<string> {
  const response = await fetch(`${URLS.issuer}/protocol/openid-connect/token`, {
    method: 'POST',
    body: new URLSearchParams({
      client_id: 'collector-tests',
      grant_type: 'password',
      username,
      password,
    }),
  });
  expect(response.ok, `jeton de ${username}`).toBe(true);
  return ((await response.json()) as { access_token: string }).access_token;
}

/** Connexion par le formulaire de Keycloak, depuis le bouton de l'en-tête. */
export async function login(page: Page, username: string, password = username): Promise<void> {
  await page.getByRole('link', { name: 'Se connecter' }).click();
  await page.locator('#username').fill(username);
  await page.locator('#password').fill(password);
  await page.locator('#kc-login').click();
  await expect(page.getByText(/^Connecté :/)).toBeVisible();
}

/** Aucune violation d'accessibilité détectable automatiquement (WCAG 2.1 A et AA). */
export async function expectAccessible(page: Page): Promise<void> {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(
    violations.map(({ id, nodes }) => `${id} : ${nodes.map((node) => node.target).join(', ')}`),
  ).toEqual([]);
}

/** Recharge la page jusqu'à ce que le texte apparaisse (traitement asynchrone par RabbitMQ). */
export async function reloadUntilVisible(page: Page, text: string | RegExp): Promise<void> {
  await expect(async () => {
    await page.reload();
    await expect(page.getByText(text).first()).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
}
