import 'server-only';
import { api } from './api';

/** API de notification-service, par la gateway (/api/notification). */
const NOTIFICATION = '/api/notification';

export interface Channels {
  inApp: boolean;
  email: boolean;
}

export interface Preferences {
  newArticle: Channels;
  priceChange: Channels;
}

export interface Notification {
  id: string;
  type: 'NOUVEL_ARTICLE' | 'CHANGEMENT_PRIX';
  articleId: string;
  articleTitle: string;
  message: string;
  createdAt: string;
  readAt: string | null;
}

export interface NotificationsPage {
  items: Notification[];
  page: number;
  limit: number;
  total: number;
  unread: number;
}

const auth = (returnTo: string) => ({ auth: true, returnTo }) as const;

export const listInterests = () =>
  api<{ categoryId: string }[]>(`${NOTIFICATION}/interests`, auth('/compte/preferences'));

export const setInterest = (categoryId: string, followed: boolean) =>
  api<void>(`${NOTIFICATION}/interests/${categoryId}`, {
    method: followed ? 'PUT' : 'DELETE',
    auth: true,
  });

export const getPreferences = () =>
  api<Preferences>(`${NOTIFICATION}/preferences`, auth('/compte/preferences'));

export const updatePreferences = (preferences: Preferences) =>
  api<Preferences>(`${NOTIFICATION}/preferences`, {
    method: 'PATCH',
    auth: true,
    body: preferences,
  });

export const listFollowedArticles = () =>
  api<{ articleId: string }[]>(`${NOTIFICATION}/followed-articles`, auth('/compte/suivis'));

export const setFollowed = (articleId: string, followed: boolean) =>
  api<void>(`${NOTIFICATION}/followed-articles/${articleId}`, {
    method: followed ? 'PUT' : 'DELETE',
    auth: true,
  });

export const listNotifications = (page = 1) =>
  api<NotificationsPage>(
    `${NOTIFICATION}/notifications?page=${page}`,
    auth('/compte/notifications'),
  );

/** Nombre de notifications non lues, pour l'en-tête ; 0 si le service ne répond pas. */
export async function unreadCount(): Promise<number> {
  try {
    return (
      await api<NotificationsPage>(`${NOTIFICATION}/notifications?unread=true&limit=1`, {
        auth: true,
      })
    ).unread;
  } catch {
    return 0;
  }
}

export const markAsRead = (id: string) =>
  api<Notification>(`${NOTIFICATION}/notifications/${id}/read`, { method: 'PATCH', auth: true });
