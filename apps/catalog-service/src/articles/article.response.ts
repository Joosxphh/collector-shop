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

/** Article tel que le voit son vendeur après soumission (statut et vendeur compris). */
export interface SubmittedArticleResponse extends PublicArticleResponse {
  sellerId: string;
  status: Article['status'];
  createdAt: Date;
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

export function toSubmittedArticle(article: Article): SubmittedArticleResponse {
  return {
    ...toPublicArticle(article),
    sellerId: article.sellerId,
    status: article.status,
    createdAt: article.createdAt,
  };
}
