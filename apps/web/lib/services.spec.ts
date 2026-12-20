// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./api', () => ({ api: vi.fn() }));
const { api } = vi.mocked(await import('./api'));
const catalog = await import('./catalog');
const notifications = await import('./notifications');

describe('appels des API par la gateway', () => {
  beforeEach(() => api.mockResolvedValue(undefined));

  it('catalog-service', async () => {
    await catalog.listCategories();
    await catalog.listArticles({ categoryId: 'c1', page: 2 });
    await catalog.listArticles({});
    await catalog.getArticle('a1');
    await catalog.becomeSeller();
    await catalog.listMyShops();
    await catalog.createShop({ name: 'B' });
    await catalog.listMyArticles(3);
    await catalog.submitArticle({} as never);
    await catalog.changePrice('a1', 100);
    expect(
      api.mock.calls.map(([path, options]) => [path, options?.method ?? 'GET', !!options?.auth]),
    ).toEqual([
      ['/api/catalog/categories', 'GET', false],
      ['/api/catalog/articles?categoryId=c1&page=2&limit=12', 'GET', false],
      ['/api/catalog/articles?limit=12', 'GET', false],
      ['/api/catalog/articles/a1', 'GET', false],
      ['/api/catalog/sellers/me', 'POST', true],
      ['/api/catalog/shops/mine', 'GET', true],
      ['/api/catalog/shops', 'POST', true],
      ['/api/catalog/shops/mine/articles?page=3', 'GET', true],
      ['/api/catalog/articles', 'POST', true],
      ['/api/catalog/articles/a1/price', 'PATCH', true],
    ]);
    expect(api.mock.calls[4][1]?.body).toEqual({ charterVersion: '2026-12' });
  });

  it('notification-service', async () => {
    await notifications.listInterests();
    await notifications.setInterest('c1', true);
    await notifications.setInterest('c1', false);
    await notifications.getPreferences();
    await notifications.updatePreferences({} as never);
    await notifications.listFollowedArticles();
    await notifications.setFollowed('a1', true);
    await notifications.setFollowed('a1', false);
    await notifications.listNotifications(2);
    await notifications.markAsRead('n1');
    expect(api.mock.calls.every(([, options]) => options?.auth)).toBe(true);
    expect(api.mock.calls.map(([path, options]) => `${options?.method ?? 'GET'} ${path}`)).toEqual([
      'GET /api/notification/interests',
      'PUT /api/notification/interests/c1',
      'DELETE /api/notification/interests/c1',
      'GET /api/notification/preferences',
      'PATCH /api/notification/preferences',
      'GET /api/notification/followed-articles',
      'PUT /api/notification/followed-articles/a1',
      'DELETE /api/notification/followed-articles/a1',
      'GET /api/notification/notifications?page=2',
      'PATCH /api/notification/notifications/n1/read',
    ]);
  });

  it('compte les notifications non lues, 0 si le service ne répond pas', async () => {
    api.mockResolvedValueOnce({ unread: 4 });
    expect(await notifications.unreadCount()).toBe(4);
    api.mockRejectedValueOnce(new Error('indisponible'));
    expect(await notifications.unreadCount()).toBe(0);
  });
});
