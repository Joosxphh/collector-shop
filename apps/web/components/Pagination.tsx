import Link from 'next/link';
import { translator } from '@/lib/i18n';

const t = translator('common');

/** Liens page précédente / suivante ; les autres paramètres de l'adresse sont conservés. */
export function Pagination({
  page,
  totalPages,
  basePath,
  params = {},
}: {
  page: number;
  totalPages: number;
  basePath: string;
  params?: Record<string, string | undefined>;
}) {
  if (totalPages <= 1) {
    return null;
  }
  const href = (target: number) => {
    const search = new URLSearchParams();
    for (const [name, value] of Object.entries(params)) {
      if (value) {
        search.set(name, value);
      }
    }
    search.set('page', String(target));
    return `${basePath}?${search.toString()}`;
  };
  return (
    <nav className="pagination" aria-label={t('pagination')}>
      {page > 1 ? (
        <Link href={href(page - 1)} rel="prev">
          {t('previousPage')}
        </Link>
      ) : (
        <span />
      )}
      <span aria-current="page">{t('pageOf', { page, total: totalPages })}</span>
      {page < totalPages ? (
        <Link href={href(page + 1)} rel="next">
          {t('nextPage')}
        </Link>
      ) : (
        <span />
      )}
    </nav>
  );
}
