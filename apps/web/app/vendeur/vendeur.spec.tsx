import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { page, SELLER_ARTICLE } from '@/test/fixtures';
import { navigationMock } from '@/test/next';

vi.mock('next/navigation', () => navigationMock());
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/catalog', () => ({
  SELLER_CHARTER_VERSION: '2026-12',
  becomeSeller: vi.fn(),
  changePrice: vi.fn(),
  createShop: vi.fn(),
  submitArticle: vi.fn(),
  listMyShops: vi.fn(),
  listMyArticles: vi.fn(),
  listCategories: vi.fn(),
}));
vi.mock('@/lib/session', () => ({
  getSessionUser: vi.fn(),
  getRefreshToken: vi.fn(),
  getIdToken: vi.fn(),
  storeSession: vi.fn(),
}));
vi.mock('@/lib/oidc', () => ({ refreshTokens: vi.fn() }));

const catalog = vi.mocked(await import('@/lib/catalog'));
const session = vi.mocked(await import('@/lib/session'));
const oidc = vi.mocked(await import('@/lib/oidc'));
const { IDLE } = await import('@/lib/action-state');
const { ApiError } = await import('@/lib/api');
const actions = await import('./actions');
const { default: SellerPage } = await import('./page');
const { default: NewArticlePage } = await import('./articles/nouveau/page');

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  Object.entries(fields).forEach(([name, value]) => data.set(name, value));
  return data;
};
const user = (roles: string[]) => ({
  id: 'u1',
  name: 'Camille',
  roles,
  expiresAt: Date.now() + 60_000,
});
const search = (params: Record<string, string> = {}) => ({ searchParams: Promise.resolve(params) });

describe('US-02 : devenir vendeur', () => {
  it('exige l’acceptation de la charte', async () => {
    expect(await actions.becomeSellerAction(IDLE, form({}))).toEqual({
      status: 'error',
      messages: ['Cochez la case pour accepter la charte.'],
    });
    expect(catalog.becomeSeller).not.toHaveBeenCalled();
  });

  it('active le rôle puis renouvelle le jeton pour qu’il porte le rôle vendeur', async () => {
    session.getRefreshToken.mockResolvedValue('rt');
    session.getIdToken.mockResolvedValue('it');
    oidc.refreshTokens.mockResolvedValue({ accessToken: 'nouveau', refreshToken: 'rt2' });

    await expect(actions.becomeSellerAction(IDLE, form({ charter: 'on' }))).rejects.toThrow(
      'NEXT_REDIRECT /vendeur?bienvenue=1',
    );
    expect(catalog.becomeSeller).toHaveBeenCalled();
    expect(oidc.refreshTokens).toHaveBeenCalledWith('rt', { accessToken: '', idToken: 'it' });
    expect(session.storeSession).toHaveBeenCalledWith({
      accessToken: 'nouveau',
      refreshToken: 'rt2',
    });
  });

  it('explique un échec de l’activation', async () => {
    catalog.becomeSeller.mockRejectedValue(new ApiError(503, ['Réessayez plus tard']));
    expect(await actions.becomeSellerAction(IDLE, form({ charter: 'on' }))).toEqual({
      status: 'error',
      messages: ["L'activation n'a pas abouti : Réessayez plus tard"],
    });
  });

  it('montre la charte à un acheteur, avec une case à cocher étiquetée', async () => {
    session.getSessionUser.mockResolvedValue(user(['acheteur']));
    render(await SellerPage(search()));
    expect(
      screen.getByRole('heading', { name: 'Devenir vendeur particulier' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: /Charte du vendeur particulier \(version 2026-12\)/ }),
    );
    const checkbox = screen.getByRole('checkbox', {
      name: "J'ai lu et j'accepte la charte du vendeur particulier",
    });
    expect(checkbox).toBeRequired();
    await userEvent.click(checkbox);
    expect(checkbox).toBeChecked();
    expect(screen.getByRole('button', { name: 'Devenir vendeur' })).toBeEnabled();
  });

  it('demande la connexion à un visiteur et refuse un compte sans rôle acheteur', async () => {
    session.getSessionUser.mockResolvedValue(null);
    await expect(SellerPage(search())).rejects.toThrow('/auth/login?returnTo=%2Fvendeur');
    session.getSessionUser.mockResolvedValue(user(['admin']));
    render(await SellerPage(search()));
    expect(screen.getByText("Votre compte n'a pas accès à cette page.")).toBeInTheDocument();
  });
});

describe('Espace vendeur', () => {
  beforeEach(() => {
    session.getSessionUser.mockResolvedValue(user(['acheteur', 'vendeur']));
    catalog.listMyShops.mockResolvedValue([
      { id: 'shop-1', name: 'Vintage 80s', description: null, badge: 'Vendeur particulier' },
    ]);
  });

  it('liste boutiques et articles, avec statut, motifs de rejet et modification du prix', async () => {
    catalog.listMyArticles.mockResolvedValue(
      page([
        {
          ...SELLER_ARTICLE,
          id: 'a2',
          title: 'Poster',
          status: 'REJETE',
          rejectionReasons: ['PHOTO_MANQUANTE'],
        },
        SELLER_ARTICLE,
      ]),
    );
    render(await SellerPage(search({ bienvenue: '1' })));

    expect(screen.getByRole('status')).toHaveTextContent('Votre espace vendeur est activé.');
    expect(screen.getByRole('heading', { name: 'Vintage 80s' })).toBeInTheDocument();
    expect(screen.getByText('Refusé')).toBeInTheDocument();
    expect(screen.getByText('Il manque une photo.')).toBeInTheDocument();
    expect(screen.getByText('Publié')).toBeInTheDocument();
    expect(screen.getByLabelText('Nouveau prix de « Vinyle original 1977 » (€)')).toHaveValue(
      '120',
    );
    expect(screen.queryByLabelText(/Nouveau prix de « Poster »/)).toBeNull();
    expect(screen.getByRole('link', { name: 'Proposer un article' })).toHaveAttribute(
      'href',
      '/vendeur/articles/nouveau',
    );
  });

  it('invite à créer une boutique, puis la crée', async () => {
    catalog.listMyShops.mockResolvedValue([]);
    catalog.listMyArticles.mockResolvedValue(page([]));
    render(await SellerPage(search()));
    expect(screen.getByText(/pas encore de boutique/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Proposer un article' })).toBeNull();
    expect(screen.getByLabelText(/Nom de la boutique/)).toBeRequired();

    expect(
      await actions.createShopAction(IDLE, form({ name: ' Posters ', description: '' })),
    ).toEqual({
      status: 'success',
      messages: ['Boutique créée.'],
    });
    expect(catalog.createShop).toHaveBeenCalledWith({ name: 'Posters' });
  });

  it('soumet un article avec des montants convertis en centimes', async () => {
    const fields = {
      shopId: 'shop-1',
      categoryId: 'cat-1',
      title: 'Vinyle',
      description: 'Pressage original',
      price: '95,50',
      shipping: '',
      photoUrls: 'https://images.collector.test/1.jpg\nhttps://images.collector.test/2.jpg',
      idempotencyKey: 'cle-du-formulaire',
    };
    await expect(actions.submitArticleAction(IDLE, form(fields))).rejects.toThrow(
      '/vendeur?soumis=1',
    );
    expect(catalog.submitArticle).toHaveBeenCalledWith(
      {
        shopId: 'shop-1',
        categoryId: 'cat-1',
        title: 'Vinyle',
        description: 'Pressage original',
        priceCents: 9_550,
        shippingCents: 0,
        photoUrls: ['https://images.collector.test/1.jpg', 'https://images.collector.test/2.jpg'],
      },
      'cle-du-formulaire',
    );
  });

  it('renvoie la saisie avec les erreurs, pour ne pas la perdre', async () => {
    const invalid = await actions.submitArticleAction(
      IDLE,
      form({ title: 'Vinyle', price: 'dix', shipping: '-1' }),
    );
    expect(invalid).toMatchObject({ status: 'error', values: { title: 'Vinyle' } });
    expect(invalid.messages).toHaveLength(2);

    catalog.submitArticle.mockRejectedValue(new ApiError(400, ['titre trop long']));
    expect(await actions.submitArticleAction(IDLE, form({ title: 'T', price: '1' }))).toMatchObject(
      {
        messages: ['titre trop long'],
        values: { title: 'T' },
      },
    );
  });

  it('garde la clé d’idempotence du formulaire après une erreur, une nouvelle par page', async () => {
    catalog.listCategories.mockResolvedValue([{ id: 'cat-1', name: 'Vinyles' }]);
    const key = (container: HTMLElement) =>
      container.querySelector<HTMLInputElement>('input[name=idempotencyKey]')?.value;
    const { container, rerender } = render(await NewArticlePage());
    const first = key(container);
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    rerender(await NewArticlePage());
    expect(key(container)).toBe(first);
    // Page en cache réaffichée (bouton Précédent) : même rendu du serveur, nouvelle clé.
    const cached = await NewArticlePage();
    expect(key(render(cached).container)).not.toBe(key(render(cached).container));

    catalog.submitArticle.mockRejectedValue(new ApiError(503, ['Réessayez']));
    const state = await actions.submitArticleAction(
      IDLE,
      form({ title: 'T', price: '1', idempotencyKey: first! }),
    );
    expect(state.values?.idempotencyKey).toBe(first);
  });

  it('modifie le prix d’un article publié', async () => {
    const id = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
    expect(await actions.changePriceAction(IDLE, form({ articleId: id, price: '99' }))).toEqual({
      status: 'success',
      messages: ['Prix modifié.'],
    });
    expect(catalog.changePrice).toHaveBeenCalledWith(id, 9_900);
    expect(
      (await actions.changePriceAction(IDLE, form({ articleId: id, price: 'x' }))).status,
    ).toBe('error');
    expect(
      (await actions.changePriceAction(IDLE, form({ articleId: 'x', price: '1' }))).status,
    ).toBe('error');
    catalog.changePrice.mockRejectedValue(new ApiError(409, ['Article non publié']));
    expect(
      await actions.changePriceAction(IDLE, form({ articleId: id, price: '1' })),
    ).toMatchObject({
      messages: ['Article non publié'],
    });
  });

  it('affiche le formulaire d’un nouvel article, chaque champ étiqueté', async () => {
    catalog.listCategories.mockResolvedValue([{ id: 'cat-1', name: 'Vinyles' }]);
    render(await NewArticlePage());
    for (const label of [
      /^Boutique/,
      /^Catégorie/,
      /^Titre/,
      /^Description/,
      /^Prix/,
      /^Frais de livraison/,
      /^Adresses des photos/,
    ]) {
      expect(screen.getByLabelText(label)).toBeInTheDocument();
    }
    expect(screen.getByLabelText(/^Description/)).toHaveAccessibleDescription(
      "Au moins 50 caractères. N'indiquez ni téléphone ni adresse email.",
    );
    expect(screen.getByRole('button', { name: "Soumettre l'article" })).toBeInTheDocument();
  });

  it('renvoie vers l’espace vendeur sans boutique ou sans le rôle', async () => {
    catalog.listMyShops.mockResolvedValue([]);
    catalog.listCategories.mockResolvedValue([]);
    render(await NewArticlePage());
    expect(screen.getByRole('link', { name: /Créez d'abord une boutique/ })).toHaveAttribute(
      'href',
      '/vendeur',
    );
    session.getSessionUser.mockResolvedValue(user(['acheteur']));
    await expect(NewArticlePage()).rejects.toThrow('NEXT_REDIRECT /vendeur');
  });
});
