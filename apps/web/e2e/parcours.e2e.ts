import { readFileSync } from 'node:fs';
import path from 'node:path';
import { type Browser, type BrowserContext, expect, type Page, test } from '@playwright/test';
import { URLS } from './env';
import { expectAccessible, login, PASSWORD, reloadUntilVisible } from './support';

const category = JSON.parse(readFileSync(path.join(__dirname, '.category.json'), 'utf8')) as {
  id: string;
  name: string;
};
const run = Date.now();
const SELLER_EMAIL = `camille.${run}@collector.test`;
const ARTICLE = `Vinyle original ${run}`;
const DESCRIPTION =
  'Pressage original de 1977, pochette en très bon état, disque sans rayure, écouté très peu.';

/**
 * Parcours principaux, enchaînés : un visiteur s'inscrit (US-01) et devient vendeur (US-02),
 * publie un article (US-05 à US-07) dont un acheteur suit le prix (US-10 à US-12).
 */
test.describe.serial('Parcours principaux', () => {
  let seller: { context: BrowserContext; page: Page };
  let buyer: { context: BrowserContext; page: Page };

  const open = async (browser: Browser) => {
    const context = await browser.newContext();
    return { context, page: await context.newPage() };
  };

  test.beforeAll(async ({ browser }) => {
    seller = await open(browser);
    buyer = await open(browser);
  });

  test.afterAll(async () => {
    await seller?.context.close();
    await buyer?.context.close();
  });

  test('US-01 : un visiteur s’inscrit et revient connecté au catalogue, avec le rôle acheteur', async () => {
    const { page } = seller;
    await page.goto('/');
    await expectAccessible(page);
    await page.getByRole('link', { name: 'Créer un compte' }).click();

    // Formulaire d'inscription de Keycloak, en français.
    await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
    await page.locator('#email').fill(SELLER_EMAIL);
    await page.locator('#firstName').fill('Camille');
    await page.locator('#lastName').fill('Collection');
    await page.locator('#password').fill('trop-court');
    await page.locator('#password-confirm').fill('trop-court');
    await page.locator('#kc-register-form [type=submit]').click();
    // Politique de mot de passe du realm.
    await expect(page.locator('#input-error-password')).toBeVisible();

    await page.locator('#password').fill(PASSWORD);
    await page.locator('#password-confirm').fill(PASSWORD);
    await page.locator('#kc-register-form [type=submit]').click();

    await expect(page).toHaveURL(`${URLS.web}/`);
    await expect(page.getByRole('heading', { level: 1, name: 'Catalogue' })).toBeVisible();
    await expect(page.getByText('Connecté : Camille Collection')).toBeVisible();
    // Rôle acheteur : l'espace acheteur est proposé.
    await expect(page.getByRole('link', { name: 'Mon compte' })).toBeVisible();
  });

  test('US-01 : l’API refuse la soumission d’un article sans authentification', async ({
    request,
  }) => {
    const response = await request.post(`${URLS.gateway}/api/catalog/articles`, { data: {} });
    expect(response.status()).toBe(401);
  });

  test('US-10 : un acheteur choisit ses centres d’intérêt et ses préférences', async () => {
    const { page } = buyer;
    await page.goto('/');
    await login(page, 'acheteur');
    await page.getByRole('link', { name: 'Mon compte' }).click();
    await expect(page.getByRole('heading', { level: 1, name: "Centres d'intérêt" })).toBeVisible();
    await expectAccessible(page);

    await page.getByRole('checkbox', { name: category.name }).check();
    await page
      .getByRole('group', { name: 'Catégories suivies' })
      .locator('..')
      .getByRole('button', { name: 'Enregistrer' })
      .click();
    await expect(page.getByRole('main').getByRole('status').first()).toHaveText(
      'Modifications enregistrées.',
    );
    await page.reload();
    await expect(page.getByRole('checkbox', { name: category.name })).toBeChecked();
  });

  test('US-02 : le nouvel acheteur accepte la charte et devient vendeur', async () => {
    const { page } = seller;
    await page.getByRole('link', { name: 'Espace vendeur' }).click();
    await expect(page.getByRole('heading', { name: 'Devenir vendeur particulier' })).toBeVisible();
    await expectAccessible(page);

    await page.getByRole('button', { name: 'Devenir vendeur' }).click();
    // Case non cochée : le navigateur bloque l'envoi (champ obligatoire).
    await expect(page.getByRole('heading', { name: 'Devenir vendeur particulier' })).toBeVisible();

    await page.getByRole('checkbox', { name: /J'ai lu et j'accepte la charte/ }).check();
    await page.getByRole('button', { name: 'Devenir vendeur' }).click();
    await expect(page.getByRole('main').getByRole('status')).toHaveText(
      'Votre espace vendeur est activé.',
    );
    await expect(page.getByRole('heading', { name: 'Mes boutiques' })).toBeVisible();
    // Le compte reste acheteur.
    await expect(page.getByRole('link', { name: 'Mon compte' })).toBeVisible();
  });

  test('US-05 à US-07 : le vendeur crée sa boutique, soumet des articles et suit leur modération', async () => {
    const { page } = seller;
    await page.getByLabel(/Nom de la boutique/).fill(`Vintage ${run}`);
    await page.getByRole('button', { name: 'Créer la boutique' }).click();
    await expect(page.getByRole('heading', { name: `Vintage ${run}` })).toBeVisible();

    const submit = async (title: string, description: string) => {
      await page.getByRole('link', { name: 'Proposer un article' }).click();
      await page.getByLabel(/^Catégorie/).selectOption(category.id);
      await page.getByLabel(/^Titre/).fill(title);
      await page.getByLabel(/^Description/).fill(description);
      await page.getByLabel(/^Prix/).fill('120');
      await page.getByLabel(/^Frais de livraison/).fill('8,50');
      await page
        .getByLabel(/^Adresses des photos/)
        .fill('https://images.collector.test/vinyle.jpg');
      await page.getByRole('button', { name: "Soumettre l'article" }).click();
      await expect(page.getByRole('main').getByRole('status')).toHaveText(
        'Article soumis : il est en cours de vérification.',
      );
    };

    await page.getByRole('link', { name: 'Proposer un article' }).click();
    await expectAccessible(page);
    await page.getByLabel(/^Prix/).fill('dix euros');
    await page.getByLabel(/^Titre/).fill('Brouillon');
    await page.getByLabel(/^Description/).fill(DESCRIPTION);
    await page.getByLabel(/^Catégorie/).selectOption(category.id);
    await page.getByLabel(/^Adresses des photos/).fill('https://images.collector.test/a.jpg');
    await page.getByRole('button', { name: "Soumettre l'article" }).click();
    await expect(page.getByRole('main').getByRole('alert')).toContainText(
      'saisissez un montant en euros',
    );
    // La saisie est conservée.
    await expect(page.getByLabel(/^Titre/)).toHaveValue('Brouillon');
    await page.goto('/vendeur');

    await submit(ARTICLE, DESCRIPTION);
    await submit(`Poster ${run}`, 'Trop court');

    const article = (title: string) => page.getByRole('listitem').filter({ hasText: title });
    await reloadUntilVisible(page, 'Publié');
    await expect(article(ARTICLE).getByText('Publié')).toBeVisible();
    await reloadUntilVisible(page, 'Refusé');
    await expect(
      article(`Poster ${run}`).getByText('La description est trop courte.'),
    ).toBeVisible();
    await expectAccessible(page);
  });

  test('US-04 : le catalogue public montre l’article publié, filtré par catégorie', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByLabel('Catégorie').selectOption(category.id);
    await page.getByRole('button', { name: 'Filtrer' }).click();
    await expect(page).toHaveURL(new RegExp(`categorie=${category.id}`));
    const card = page.getByRole('article').filter({ hasText: ARTICLE });
    await expect(card.getByText('120 €')).toBeVisible();
    await expect(card.getByText('Livraison : 8,50 €')).toBeVisible();
    await expect(card.getByText('Vendeur particulier')).toBeVisible();
    await expect(page.getByText(`Poster ${run}`)).toHaveCount(0);

    await card.getByRole('link', { name: ARTICLE }).click();
    await expect(page.getByRole('heading', { level: 1, name: ARTICLE })).toBeVisible();
    await expect(page.getByText(`Vendu par Vintage ${run}`)).toBeVisible();
    await expectAccessible(page);
  });

  test('US-09, US-11 et US-12 : l’acheteur suit le prix et reçoit les notifications', async () => {
    const { page } = buyer;
    await page.goto('/compte/notifications');
    await reloadUntilVisible(page, ARTICLE);

    await page
      .getByRole('link', { name: new RegExp(ARTICLE) })
      .first()
      .click();
    await page.getByRole('button', { name: 'Suivre le prix' }).click();
    await expect(page.getByText('Vous suivez le prix de cet article.')).toBeVisible();

    await seller.page.goto('/vendeur');
    await seller.page.getByLabel(`Nouveau prix de « ${ARTICLE} » (€)`).fill('110');
    await seller.page.getByRole('button', { name: 'Modifier le prix' }).click();
    await expect(seller.page.getByRole('main').getByRole('status')).toHaveText('Prix modifié.');

    await page.goto('/compte/suivis');
    await expect(
      page.getByRole('listitem').filter({ hasText: ARTICLE }).getByText('110 €'),
    ).toBeVisible();
    await page.goto('/compte/notifications');
    await reloadUntilVisible(page, /Prix en baisse/);
    await expectAccessible(page);

    const unread = page.getByRole('button', { name: /^Marquer comme lue/ });
    const count = await unread.count();
    await unread.first().click();
    await expect(unread).toHaveCount(count - 1);
  });

  test('Navigation au clavier : lien d’évitement, puis menu', async ({ page }) => {
    await page.goto('/');
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: 'Aller au contenu' });
    await expect(skip).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#contenu$/);
    await page.keyboard.press('Tab');
    await expect(page.getByLabel('Catégorie')).toBeFocused();
  });

  test('Déconnexion : la session Keycloak est fermée', async () => {
    const { page } = seller;
    await page.goto('/');
    await page.getByRole('button', { name: 'Se déconnecter' }).click();
    await expect(page.getByRole('link', { name: 'Se connecter' })).toBeVisible();
    await page.goto('/vendeur');
    // Plus de session Keycloak : le formulaire de connexion est demandé.
    await expect(page.locator('#username')).toBeVisible();
  });
});
