import Link from 'next/link';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { loginPath } from '@/lib/api';
import { translator } from '@/lib/i18n';
import { getSessionUser } from '@/lib/session';
import { hasRole } from '@/lib/tokens';

const t = translator('buyer');
const auth = translator('auth');

/** Espace acheteur : réservé au rôle « acheteur ». */
export default async function AccountLayout({ children }: { children: ReactNode }) {
  const user = await getSessionUser();
  if (!user) {
    redirect(loginPath('/compte/preferences'));
  }
  if (!hasRole(user, 'acheteur')) {
    return (
      <>
        <h1>{auth('forbiddenTitle')}</h1>
        <p>{auth('forbiddenText')}</p>
      </>
    );
  }
  return (
    <div className="account">
      <nav aria-label={t('accountNavigation')} className="subnav">
        <ul>
          <li>
            <Link href="/compte/preferences">{t('navPreferences')}</Link>
          </li>
          <li>
            <Link href="/compte/suivis">{t('navFollowed')}</Link>
          </li>
          <li>
            <Link href="/compte/notifications">{t('navNotifications')}</Link>
          </li>
        </ul>
      </nav>
      <div>{children}</div>
    </div>
  );
}
