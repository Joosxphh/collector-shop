import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ARTICLE, CATEGORY } from '@/test/fixtures';
import { navigationMock } from '@/test/next';

vi.mock('next/navigation', () => navigationMock());
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/catalog', () => ({ listCategories: vi.fn(), getArticle: vi.fn() }));
vi.mock('@/lib/session', () => ({ getSessionUser: vi.fn() }));
vi.mock('@/lib/notifications', () => ({
  listInterests: vi.fn(),
  setInterest: vi.fn(),
  getPreferences: vi.fn(),
  updatePreferences: vi.fn(),
  listFollowedArticles: vi.fn(),
  listNotifications: vi.fn(),
  markAsRead: vi.fn(),
}));

const catalog = vi.mocked(await import('@/lib/catalog'));
const session = vi.mocked(await import('@/lib/session'));
const notifications = vi.mocked(await import('@/lib/notifications'));
const { IDLE } = await import('@/lib/action-state');
const { ApiError } = await import('@/lib/api');
const actions = await import('./actions');
const { default: AccountLayout } = await import('./layout');
const { default: PreferencesPage } = await import('./preferences/page');
const { default: FollowedPage } = await import('./suivis/page');
const { default: NotificationsPage } = await import('./notifications/page');

const OTHER = { id: '0b1c2d3e-4f50-4a6b-8c7d-8e9f0a1b2c3d', name: 'Posters' };
const NOTIFICATION_ID = '5e6f7a8b-9c0d-4e1f-a2b3-c4d5e6f7a8b9';
const user = (roles: string[]) => ({
  id: 'u1',
  name: 'Camille',
  roles,
  expiresAt: Date.now() + 60_000,
});
const PREFERENCES = {
  newArticle: { inApp: true, email: false },
  priceChange: { inApp: true, email: true },
};

describe('Espace acheteur', () => {
  beforeEach(() => {
    session.getSessionUser.mockResolvedValue(user(['acheteur']));
  });

  it('est réservé aux acheteurs connectés', async () => {
    render(await AccountLayout({ children: <p>contenu</p> }));
    expect(screen.getByRole('navigation', { name: 'Rubriques du compte' })).toBeInTheDocument();
    expect(screen.getByText('contenu')).toBeInTheDocument();

    session.getSessionUser.mockResolvedValue(user(['admin']));
    render(await AccountLayout({ children: <p>secret</p> }));
    expect(screen.queryByText('secret')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Accès réservé' })).toBeInTheDocument();

    session.getSessionUser.mockResolvedValue(null);
    await expect(AccountLayout({ children: null })).rejects.toThrow('/auth/login');
  });

  it('US-10 : affiche centres d’intérêt et préférences cochés selon l’état enregistré', async () => {
    catalog.listCategories.mockResolvedValue([CATEGORY, OTHER]);
    notifications.listInterests.mockResolvedValue([{ categoryId: CATEGORY.id }]);
    notifications.getPreferences.mockResolvedValue(PREFERENCES);
    render(await PreferencesPage());

    const interests = screen.getByRole('group', { name: 'Catégories suivies' });
    expect(within(interests).getByRole('checkbox', { name: 'Vinyles' })).toBeChecked();
    expect(within(interests).getByRole('checkbox', { name: 'Posters' })).not.toBeChecked();
    const priceChange = screen.getByRole('group', {
      name: "Changement de prix d'un article suivi",
    });
    expect(within(priceChange).getByRole('checkbox', { name: 'Par email' })).toBeChecked();
    const newArticle = screen.getByRole('group', {
      name: "Nouvel article dans mes centres d'intérêt",
    });
    expect(within(newArticle).getByRole('checkbox', { name: 'Par email' })).not.toBeChecked();
  });

  it('US-10 : n’envoie que les centres d’intérêt ajoutés ou retirés', async () => {
    notifications.listInterests.mockResolvedValue([{ categoryId: CATEGORY.id }]);
    const form = new FormData();
    form.append('categoryId', OTHER.id);
    form.append('categoryId', 'pas-un-uuid');
    expect(await actions.saveInterestsAction(IDLE, form)).toMatchObject({ status: 'success' });
    expect(notifications.setInterest.mock.calls).toEqual([
      [OTHER.id, true],
      [CATEGORY.id, false],
    ]);
  });

  it('US-10 : enregistre les quatre canaux', async () => {
    const form = new FormData();
    form.set('newArticle.inApp', 'on');
    form.set('priceChange.email', 'on');
    expect(await actions.savePreferencesAction(IDLE, form)).toMatchObject({ status: 'success' });
    expect(notifications.updatePreferences).toHaveBeenCalledWith({
      newArticle: { inApp: true, email: false },
      priceChange: { inApp: false, email: true },
    });
    notifications.updatePreferences.mockRejectedValue(new ApiError(400, ['invalide']));
    expect(await actions.savePreferencesAction(IDLE, form)).toMatchObject({
      messages: ['invalide'],
    });
  });

  it('US-12 : liste les articles suivis avec leur prix, et ceux qui ne sont plus en vente', async () => {
    notifications.listFollowedArticles.mockResolvedValue([
      { articleId: ARTICLE.id },
      { articleId: 'retire' },
    ]);
    catalog.getArticle.mockImplementation(async (id) => {
      if (id === ARTICLE.id) {
        return ARTICLE;
      }
      throw new ApiError(404, ['Article introuvable']);
    });
    render(await FollowedPage());
    expect(screen.getByRole('link', { name: ARTICLE.title })).toHaveAttribute(
      'href',
      `/articles/${ARTICLE.id}`,
    );
    expect(screen.getByText("Article qui n'est plus en vente")).toBeInTheDocument();
  });

  it('US-11/US-12 : liste les notifications et propose de marquer les non lues', async () => {
    notifications.listNotifications.mockResolvedValue({
      items: [
        {
          id: NOTIFICATION_ID,
          type: 'CHANGEMENT_PRIX',
          articleId: ARTICLE.id,
          articleTitle: ARTICLE.title,
          message: 'Le prix de « Vinyle original 1977 » passe de 120 € à 99 €.',
          createdAt: '2026-12-20T10:00:00Z',
          readAt: null,
        },
        {
          id: 'n2',
          type: 'NOUVEL_ARTICLE',
          articleId: ARTICLE.id,
          articleTitle: ARTICLE.title,
          message: 'Nouvel article dans Vinyles',
          createdAt: '2026-12-19T10:00:00Z',
          readAt: '2026-12-19T11:00:00Z',
        },
      ],
      page: 1,
      limit: 20,
      total: 2,
      unread: 1,
    });
    render(await NotificationsPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByText('1 notification non lue.')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: ARTICLE.title })[0]).toHaveAttribute(
      'href',
      `/articles/${ARTICLE.id}`,
    );
    expect(screen.getByText(/passe de 120 € à 99 €/)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Marquer comme lue/ })).toHaveLength(1);
    expect(
      screen.getByRole('button', { name: 'Marquer comme lue : Vinyle original 1977' }),
    ).toBeInTheDocument();

    const form = new FormData();
    form.set('id', NOTIFICATION_ID);
    expect(await actions.markAsReadAction(IDLE, form)).toEqual(IDLE);
    expect(notifications.markAsRead).toHaveBeenCalledWith(NOTIFICATION_ID);
    form.set('id', 'x');
    expect((await actions.markAsReadAction(IDLE, form)).status).toBe('error');
  });

  it('annonce une liste vide', async () => {
    notifications.listNotifications.mockResolvedValue({
      items: [],
      page: 1,
      limit: 20,
      total: 0,
      unread: 0,
    });
    notifications.listFollowedArticles.mockResolvedValue([]);
    render(await NotificationsPage({ searchParams: Promise.resolve({ page: '2' }) }));
    render(await FollowedPage());
    expect(screen.getByText('Aucune notification pour le moment.')).toBeInTheDocument();
    expect(screen.getByText(/Vous ne suivez aucun article/)).toBeInTheDocument();
    expect(notifications.listNotifications).toHaveBeenCalledWith(2);
  });
});
