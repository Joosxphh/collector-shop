import type { Article } from './article.entity';

/** Vue publique d'un article (catalogue) : pas d'informations internes (statut, vendeur). */
export interface PublicArticleResponse {
  id: string;
  title: string;
  description: string;
  /** Prix et frais de port en centimes d'euro. */
  priceCents: number;
  shippingCents: number;
  currency: 'EUR';
  photoUrls: string[];
  categoryId: string;
  shopId: string;
  publishedAt: Date | null;
}

export interface Page<T> {
  items: T[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export function toPublicArticle(article: Article): PublicArticleResponse {
  return {
    id: article.id,
    title: article.title,
    description: article.description,
    priceCents: article.priceCents,
    shippingCents: article.shippingCents,
    currency: 'EUR',
    photoUrls: article.photoUrls,
    categoryId: article.categoryId,
    shopId: article.shopId,
    publishedAt: article.publishedAt,
  };
}
