import type { Metadata } from 'next';
import Link from 'next/link';
import { Pagination } from '@/components/Pagination';
import { formatDate, plural, translator } from '@/lib/i18n';
import { listNotifications } from '@/lib/notifications';
import { pageParam } from '@/lib/params';
import { MarkAsReadForm } from '../forms';

const t = translator('buyer');

export const metadata: Metadata = { title: t('notificationsTitle') };

/** US-11 et US-12 : notifications de l'acheteur, les plus récentes d'abord. */
export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const page = pageParam((await searchParams).page);
  const notifications = await listNotifications(page);
  const totalPages = Math.ceil(notifications.total / notifications.limit);
  return (
    <>
      <h1>{t('notificationsTitle')}</h1>
      <p className="lead">{plural(t, 'unreadSummary', notifications.unread)}</p>
      {notifications.items.length === 0 ? (
        <p>{t('noNotifications')}</p>
      ) : (
        <ul className="list">
          {notifications.items.map((notification) => (
            <li key={notification.id} className={notification.readAt ? 'panel' : 'panel unread'}>
              {!notification.readAt && <span className="badge">{t('unread')}</span>}
              <h2 className="h3">
                <Link href={`/articles/${notification.articleId}`}>
                  {notification.articleTitle}
                </Link>
              </h2>
              <p>{notification.message}</p>
              <p className="muted">
                {t('receivedOn', { date: formatDate(notification.createdAt) })}
              </p>
              {!notification.readAt && (
                <MarkAsReadForm id={notification.id} title={notification.articleTitle} />
              )}
            </li>
          ))}
        </ul>
      )}
      <Pagination page={page} totalPages={totalPages} basePath="/compte/notifications" />
    </>
  );
}
