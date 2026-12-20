import type { Metadata } from 'next';
import Link from 'next/link';
import { Price } from '@/components/Price';
import { getArticle, type PublicArticle } from '@/lib/catalog';
import { translator } from '@/lib/i18n';
import { listFollowedArticles } from '@/lib/notifications';

const t = translator('buyer');

export const metadata: Metadata = { title: t('followedTitle') };

/** US-12 : articles dont l'acheteur suit le prix, avec leur prix actuel. */
export default async function FollowedPage() {
  const followed = await listFollowedArticles();
  const articles = await Promise.all(
    followed.map(({ articleId }) =>
      getArticle(articleId).then(
        (article): PublicArticle | { id: string } => article,
        () => ({ id: articleId }),
      ),
    ),
  );
  return (
    <>
      <h1>{t('followedTitle')}</h1>
      <p className="lead">{t('followedIntro')}</p>
      {articles.length === 0 ? (
        <p>{t('noFollowed')}</p>
      ) : (
        <ul className="list">
          {articles.map((article) =>
            'title' in article ? (
              <li key={article.id} className="panel">
                <h2 className="h3">
                  <Link href={`/articles/${article.id}`}>{article.title}</Link>
                </h2>
                <Price priceCents={article.priceCents} shippingCents={article.shippingCents} />
              </li>
            ) : (
              <li key={article.id} className="panel muted">
                {t('unavailableArticle')}
              </li>
            ),
          )}
        </ul>
      )}
    </>
  );
}
