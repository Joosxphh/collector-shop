import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ARTICLE, CATEGORY, page } from '@/test/fixtures';
import { navigationMock } from '@/test/next';

vi.mock('next/navigation', () => navigationMock());
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/catalog', () => ({
  listCategories: vi.fn(),
  listArticles: vi.fn(),
  getArticle: vi.fn(),
}));
vi.mock('@/lib/session', () => ({ getSessionUser: vi.fn() }));
vi.mock('@/lib/notifications', () => ({
  listFollowedArticles: vi.fn(),
  setFollowed: vi.fn(),
  unreadCount: vi.fn(),
}));
vi.mock('@/app/auth/actions', () => ({ logout: vi.fn() }));

const catalog = vi.mocked(await import('@/lib/catalog'));
const session = vi.mocked(await import('@/lib/session'));
const notifications = vi.mocked(await import('@/lib/notifications'));
const { IDLE } = await import('@/lib/action-state');
const { ApiError } = await import('@/lib/api');
const { default: CatalogPage } = await import('./page');
const { default: ArticlePage, generateMetadata } = await import('./articles/[id]/page');
const { toggleFollow } = await import('./articles/[id]/actions');
const { Header } = await import('@/components/Header');
const { default: NotFound } = await import('./not-found');
const { default: ErrorPage } = await import('./error');

const user = (roles: string[]) => ({
  id: 'u1',
  name: 'Camille',
  roles,
  expiresAt: Date.now() + 60_000,
});
const params = { params: Promise.resolve({ id: ARTICLE.id }) };

describe('US-04 : catalogue public', () => {
  beforeEach(() => {
    catalog.listCategories.mockResolvedValue([CATEGORY]);
  });

  it('liste les articles publiés et filtre par catégorie, avec un sélecteur étiqueté', async () => {
    catalog.listArticles.mockResolvedValue(page([ARTICLE], { total: 13, totalPages: 2 }));
    render(
      await CatalogPage({ searchParams: Promise.resolve({ categorie: CATEGORY.id, page: '1' }) }),
    );
    expect(catalog.listArticles).toHaveBeenCalledWith({ categoryId: CATEGORY.id, page: 1 });
    expect(screen.getByRole('heading', { level: 1, name: 'Catalogue' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Catégorie' })).toHaveValue(CATEGORY.id);
    expect(screen.getByText('13 articles')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: ARTICLE.title })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Page suivante' })).toHaveAttribute(
      'href',
      `/?categorie=${CATEGORY.id}&page=2`,
    );
  });

  it('annonce un catalogue vide et un échec de connexion', async () => {
    catalog.listArticles.mockResolvedValue(page([]));
    render(await CatalogPage({ searchParams: Promise.resolve({ connexion: 'echec' }) }));
    expect(screen.getByRole('alert')).toHaveTextContent("La connexion n'a pas abouti.");
    expect(screen.getByText(/Aucun article publié/)).toBeInTheDocument();
  });
});

describe('Fiche article', () => {
  beforeEach(() => {
    catalog.listCategories.mockResolvedValue([CATEGORY]);
    catalog.getArticle.mockResolvedValue(ARTICLE);
  });

  it('montre boutique, badge « Vendeur particulier », catégorie et suivi du prix', async () => {
    session.getSessionUser.mockResolvedValue(user(['acheteur']));
    notifications.listFollowedArticles.mockResolvedValue([{ articleId: ARTICLE.id }]);
    render(await ArticlePage(params));
    expect(screen.getByRole('heading', { level: 1, name: ARTICLE.title })).toBeInTheDocument();
    expect(screen.getByText('Vendeur particulier')).toBeInTheDocument();
    expect(screen.getByText('Catégorie : Vinyles')).toBeInTheDocument();
    expect(screen.getByText('Vous suivez le prix de cet article.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ne plus suivre' })).toBeInTheDocument();
    expect(await generateMetadata(params)).toEqual({ title: ARTICLE.title });
  });

  it('invite un visiteur à se connecter pour suivre le prix', async () => {
    session.getSessionUser.mockResolvedValue(null);
    render(await ArticlePage(params));
    expect(screen.getByRole('link', { name: /Connectez-vous pour suivre/ })).toHaveAttribute(
      'href',
      `/auth/login?returnTo=${encodeURIComponent(`/articles/${ARTICLE.id}`)}`,
    );
    expect(notifications.listFollowedArticles).not.toHaveBeenCalled();
  });

  it('répond 404 pour un article absent, non publié ou un identifiant invalide', async () => {
    catalog.getArticle.mockRejectedValue(new ApiError(404, ['Article introuvable']));
    await expect(ArticlePage(params)).rejects.toThrow('404');
    await expect(ArticlePage({ params: Promise.resolve({ id: 'x' }) })).rejects.toThrow('404');
    catalog.getArticle.mockRejectedValue(new ApiError(503, ['indisponible']));
    await expect(ArticlePage(params)).rejects.toThrow('indisponible');
  });

  it('US-12 : suit et ne suit plus le prix', async () => {
    const form = new FormData();
    form.set('articleId', ARTICLE.id);
    form.set('follow', 'true');
    const idle = IDLE;
    expect(await toggleFollow(idle, form)).toEqual(idle);
    expect(notifications.setFollowed).toHaveBeenCalledWith(ARTICLE.id, true);
    notifications.setFollowed.mockRejectedValue(new ApiError(403, ['Réservé aux acheteurs']));
    expect(await toggleFollow(idle, form)).toMatchObject({ messages: ['Réservé aux acheteurs'] });
    form.set('articleId', 'x');
    expect(await toggleFollow(idle, form)).toEqual(idle);
  });
});

describe('En-tête', () => {
  it('propose connexion et inscription à un visiteur', async () => {
    session.getSessionUser.mockResolvedValue(null);
    render(await Header());
    expect(screen.getByRole('link', { name: 'Se connecter' })).toHaveAttribute(
      'href',
      '/auth/login?returnTo=%2Farticles%2F1',
    );
    expect(screen.getByRole('link', { name: 'Créer un compte' })).toHaveAttribute(
      'href',
      '/auth/register',
    );
    expect(screen.queryByRole('link', { name: 'Espace vendeur' })).toBeNull();
  });

  it('montre les espaces, les notifications non lues et la déconnexion', async () => {
    session.getSessionUser.mockResolvedValue(user(['acheteur']));
    notifications.unreadCount.mockResolvedValue(2);
    render(await Header());
    const nav = screen.getByRole('navigation', { name: 'Navigation principale' });
    expect(nav).toHaveTextContent('Espace vendeur');
    expect(screen.getByRole('link', { name: 'Notifications (2 non lues)' })).toBeInTheDocument();
    expect(screen.getByText('Connecté : Camille')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Se déconnecter' })).toBeInTheDocument();
  });
});

describe('Pages d’erreur', () => {
  it('guident vers le catalogue ou un nouvel essai', () => {
    const reset = vi.fn();
    render(<NotFound />);
    render(<ErrorPage error={new Error('x')} reset={reset} />);
    expect(screen.getByRole('link', { name: 'Retour au catalogue' })).toHaveAttribute('href', '/');
    screen.getByRole('button', { name: 'Réessayer' }).click();
    expect(reset).toHaveBeenCalled();
  });
});
