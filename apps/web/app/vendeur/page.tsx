import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Pagination } from '@/components/Pagination';
import { Price } from '@/components/Price';
import { SellerBadge } from '@/components/SellerBadge';
import { reasonLabel, StatusBadge } from '@/components/StatusBadge';
import { loginPath } from '@/lib/api';
import { listMyArticles, listMyShops, SELLER_CHARTER_VERSION } from '@/lib/catalog';
import { formatDate, translator } from '@/lib/i18n';
import { pageParam } from '@/lib/params';
import { getSessionUser } from '@/lib/session';
import { hasRole } from '@/lib/tokens';
import { BecomeSellerForm, CreateShopForm, PriceForm } from './forms';

const t = translator('seller');
const auth = translator('auth');

export const metadata: Metadata = { title: t('title') };

/** Espace vendeur : devenir vendeur (US-02), boutiques (US-05), articles et modération. */
export default async function SellerPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; bienvenue?: string; soumis?: string }>;
}) {
  const user = await getSessionUser();
  if (!user) {
    redirect(loginPath('/vendeur'));
  }
  const search = await searchParams;
  if (!hasRole(user, 'vendeur')) {
    return (
      <>
        <h1>{t('title')}</h1>
        {hasRole(user, 'acheteur') ? (
          <BecomeSellerForm version={SELLER_CHARTER_VERSION} />
        ) : (
          <p>{auth('forbiddenText')}</p>
        )}
      </>
    );
  }

  const [shops, articles] = await Promise.all([
    listMyShops(),
    listMyArticles(pageParam(search.page)),
  ]);
  return (
    <>
      <h1>{t('title')}</h1>
      {(search.bienvenue || search.soumis) && (
        <p role="status" className="notice success">
          {search.soumis ? t('submitted') : t('welcome')}
        </p>
      )}

      <section aria-labelledby="boutiques">
        <h2 id="boutiques">{t('shopsTitle')}</h2>
        {shops.length === 0 ? (
          <p>{t('noShops')}</p>
        ) : (
          <ul className="shops">
            {shops.map((shop) => (
              <li key={shop.id} className="panel">
                <h3>{shop.name}</h3>
                <SellerBadge label={shop.badge} />
                {shop.description && <p>{shop.description}</p>}
              </li>
            ))}
          </ul>
        )}
        <CreateShopForm />
      </section>

      <section aria-labelledby="articles">
        <div className="section-header">
          <h2 id="articles">{t('articlesTitle')}</h2>
          {shops.length > 0 && (
            <Link href="/vendeur/articles/nouveau" className="button">
              {t('newArticle')}
            </Link>
          )}
        </div>
        {articles.items.length === 0 ? (
          <p>{t('noArticles')}</p>
        ) : (
          <ul className="seller-articles">
            {articles.items.map((article) => (
              <li key={article.id} className="panel">
                <div className="section-header">
                  <h3>{article.title}</h3>
                  <StatusBadge status={article.status} />
                </div>
                <p className="muted">
                  {article.shopName} · {t('submittedOn', { date: formatDate(article.createdAt) })}
                </p>
                <Price priceCents={article.priceCents} shippingCents={article.shippingCents} />
                {article.status === 'REJETE' && article.rejectionReasons.length > 0 && (
                  <div className="notice error">
                    <h4>{t('rejectionTitle')}</h4>
                    <ul>
                      {article.rejectionReasons.map((reason) => (
                        <li key={reason}>{reasonLabel(reason)}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {article.status === 'PUBLIE' && (
                  <>
                    <PriceForm
                      articleId={article.id}
                      title={article.title}
                      priceCents={article.priceCents}
                    />
                    <p>
                      <Link href={`/articles/${article.id}`}>{t('viewArticle')}</Link>
                    </p>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        <Pagination page={articles.page} totalPages={articles.totalPages} basePath="/vendeur" />
      </section>
    </>
  );
}
