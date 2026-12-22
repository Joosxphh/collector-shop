'use client';

import { usePathname } from 'next/navigation';
import { translator } from '@/lib/i18n';

const t = translator('common');

/** Connexion et inscription ; la connexion ramène à la page en cours. */
export function LoginLinks() {
  const pathname = usePathname() || '/';
  return (
    <>
      <a href={`/auth/login?returnTo=${encodeURIComponent(pathname)}`} className="button secondary">
        {t('login')}
      </a>
      <a href="/auth/register" className="button">
        {t('register')}
      </a>
    </>
  );
}
