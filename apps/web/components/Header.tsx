import Link from 'next/link';
import { logout } from '@/app/auth/actions';
import { plural, translator } from '@/lib/i18n';
import { unreadCount } from '@/lib/notifications';
import { getSessionUser } from '@/lib/session';
import { hasRole } from '@/lib/tokens';
import { LoginLinks } from './LoginLinks';
import { SubmitButton } from './SubmitButton';

const t = translator('common');

export async function Header() {
  const user = await getSessionUser();
  const buyer = hasRole(user, 'acheteur');
  const unread = buyer ? await unreadCount() : 0;
  return (
    <header className="site-header">
      <div className="container header-inner">
        <Link href="/" className="brand">
          {t('siteName')}
        </Link>
        <nav aria-label={t('mainNavigation')}>
          <ul className="nav">
            <li>
              <Link href="/">{t('navCatalog')}</Link>
            </li>
            {user && (
              <li>
                <Link href="/vendeur">{t('navSeller')}</Link>
              </li>
            )}
            {buyer && (
              <>
                <li>
                  <Link href="/compte/preferences">{t('navBuyer')}</Link>
                </li>
                <li>
                  <Link href="/compte/notifications">
                    {unread > 0
                      ? plural(t, 'navNotificationsUnread', unread)
                      : t('navNotifications')}
                  </Link>
                </li>
              </>
            )}
          </ul>
        </nav>
        <div className="session">
          {user ? (
            <>
              <span className="muted">{t('signedInAs', { name: user.name })}</span>
              <form action={logout}>
                <SubmitButton className="button secondary">{t('logout')}</SubmitButton>
              </form>
            </>
          ) : (
            <LoginLinks />
          )}
        </div>
      </div>
    </header>
  );
}
