import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Photo } from '@/components/Photo';
import { Price } from '@/components/Price';
import { SellerBadge } from '@/components/SellerBadge';
import { ApiError } from '@/lib/api';
import { getArticle, listCategories, type PublicArticle } from '@/lib/catalog';
import { formatDate, translator } from '@/lib/i18n';
import { listFollowedArticles } from '@/lib/notifications';
import { isUuid } from '@/lib/params';
import { getSessionUser } from '@/lib/session';
import { hasRole } from '@/lib/tokens';
import { FollowForm } from './FollowForm';

const t = translator('catalog');

async function load(id: string): Promise<PublicArticle> {
  if (!isUuid(id)) {
    notFound();
  }
  try {
    return await getArticle(id);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      notFound();
    }
    throw error;
  }
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  return { title: (await load((await params).id)).title };
}

/** Fiche d'un article publié : photos, prix et livraison, boutique et badge (US-04, US-05). */
export default async function ArticlePage({ params }: { params: Promise<{ id: string }> }) {
  const article = await load((await params).id);
  const [categories, user] = await Promise.all([listCategories(), getSessionUser()]);
  const category = categories.find((item) => item.id === article.categoryId);
  const buyer = hasRole(user, 'acheteur');
  const followed = buyer
    ? (await listFollowedArticles()).some((item) => item.articleId === article.id)
    : false;

  return (
    <article className="article-detail">
      <div className="gallery">
        {article.photoUrls.map((url, index) => (
          <Photo
            key={url}
            src={url}
            alt={t('photoAlt', { title: article.title, index: index + 1 })}
          />
        ))}
      </div>
      <div className="article-info">
        <h1>{article.title}</h1>
        <Price priceCents={article.priceCents} shippingCents={article.shippingCents} />
        <p>
          {t('soldBy', { shop: article.shopName })} <SellerBadge label={article.sellerBadge} />
        </p>
        {category && <p className="muted">{t('category', { name: category.name })}</p>}
        {article.publishedAt && (
          <p className="muted">{t('publishedOn', { date: formatDate(article.publishedAt) })}</p>
        )}
        <h2>{t('description')}</h2>
        <p className="description">{article.description}</p>
        {buyer ? (
          <FollowForm articleId={article.id} followed={followed} />
        ) : (
          !user && (
            <p>
              <a href={`/auth/login?returnTo=${encodeURIComponent(`/articles/${article.id}`)}`}>
                {t('loginToFollow')}
              </a>
            </p>
          )
        )}
      </div>
    </article>
  );
}
