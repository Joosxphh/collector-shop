import Link from 'next/link';
import { translator } from '@/lib/i18n';

const t = translator('common');

export default function NotFound() {
  return (
    <>
      <h1>{t('notFoundTitle')}</h1>
      <p>{t('notFoundText')}</p>
      <p>
        <Link href="/">{t('backToCatalog')}</Link>
      </p>
    </>
  );
}
