import Link from 'next/link';
import type { PublicArticle } from '@/lib/catalog';
import { translator } from '@/lib/i18n';
import { Photo } from './Photo';
import { Price } from './Price';
import { SellerBadge } from './SellerBadge';

const t = translator('catalog');

/** Article dans la liste du catalogue : photo, titre, prix et livraison, boutique. */
export function ArticleCard({ article }: { article: PublicArticle }) {
  return (
    <article className="card">
      <Photo
        src={article.photoUrls[0]}
        alt={t('photoAlt', { title: article.title, index: 1 })}
        className="card-photo"
      />
      <div className="card-body">
        <h3 className="card-title">
          <Link href={`/articles/${article.id}`}>{article.title}</Link>
        </h3>
        <Price priceCents={article.priceCents} shippingCents={article.shippingCents} />
        <p className="muted">
          {t('soldBy', { shop: article.shopName })} <SellerBadge label={article.sellerBadge} />
        </p>
      </div>
    </article>
  );
}
