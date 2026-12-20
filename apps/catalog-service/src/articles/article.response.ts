import { PRIVATE_SELLER_BADGE } from '../shops/shop.response';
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
  /** Boutique du vendeur et son badge (US-05), affichés sur la fiche de l'article. */
  shopName: string;
  sellerBadge: typeof PRIVATE_SELLER_BADGE;
  publishedAt: Date | null;
}

/** Article tel que le voit son vendeur après soumission (statut et vendeur compris). */
export interface SubmittedArticleResponse extends PublicArticleResponse {
  sellerId: string;
  status: Article['status'];
  createdAt: Date;
}

/** Article dans l'espace du vendeur : statut et motifs de rejet de la modération. */
export interface SellerArticleResponse extends SubmittedArticleResponse {
  rejectionReasons: string[];
  moderatedAt: Date | null;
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
    shopName: article.shop?.name ?? '',
    sellerBadge: PRIVATE_SELLER_BADGE,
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

export function toSellerArticle(article: Article): SellerArticleResponse {
  return {
    ...toSubmittedArticle(article),
    rejectionReasons: article.rejectionReasons ?? [],
    moderatedAt: article.moderatedAt,
  };
}
