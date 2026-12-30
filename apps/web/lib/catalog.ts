import 'server-only';
import { api } from './api';

/** API de catalog-service, par la gateway (/api/catalog). */
const CATALOG = '/api/catalog';

export interface Category {
  id: string;
  name: string;
}

export type ArticleStatus = 'SOUMIS' | 'EN_REVUE' | 'PUBLIE' | 'REJETE';

export interface PublicArticle {
  id: string;
  title: string;
  description: string;
  priceCents: number;
  shippingCents: number;
  photoUrls: string[];
  categoryId: string;
  shopId: string;
  shopName: string;
  sellerBadge: string;
  publishedAt: string | null;
}

export interface SellerArticle extends PublicArticle {
  status: ArticleStatus;
  rejectionReasons: string[];
  createdAt: string;
}

export interface Page<T> {
  items: T[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface Shop {
  id: string;
  name: string;
  description: string | null;
  badge: string;
}

export interface NewArticle {
  shopId: string;
  categoryId: string;
  title: string;
  description: string;
  priceCents: number;
  shippingCents: number;
  photoUrls: string[];
}

export const SELLER_CHARTER_VERSION = '2026-12';

const query = (params: Record<string, string | number | undefined>) => {
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') {
      search.set(name, String(value));
    }
  }
  const text = search.toString();
  return text ? `?${text}` : '';
};

export const listCategories = () => api<Category[]>(`${CATALOG}/categories`);

export const listArticles = (params: { categoryId?: string; page?: number }) =>
  api<Page<PublicArticle>>(`${CATALOG}/articles${query({ ...params, limit: 12 })}`);

export const getArticle = (id: string) => api<PublicArticle>(`${CATALOG}/articles/${id}`);

export const becomeSeller = () =>
  api<{ roles: string[] }>(`${CATALOG}/sellers/me`, {
    method: 'POST',
    auth: true,
    body: { charterVersion: SELLER_CHARTER_VERSION },
  });

export const listMyShops = () =>
  api<Shop[]>(`${CATALOG}/shops/mine`, { auth: true, returnTo: '/vendeur' });

export const createShop = (shop: { name: string; description?: string }) =>
  api<Shop>(`${CATALOG}/shops`, { method: 'POST', auth: true, body: shop });

export const listMyArticles = (page = 1) =>
  api<Page<SellerArticle>>(`${CATALOG}/shops/mine/articles${query({ page })}`, {
    auth: true,
    returnTo: '/vendeur',
  });

/** idempotencyKey : la même pour chaque envoi d'un même formulaire, un seul article est créé. */
export const submitArticle = (article: NewArticle, idempotencyKey?: string) =>
  api<SellerArticle>(`${CATALOG}/articles`, {
    method: 'POST',
    auth: true,
    body: article,
    idempotencyKey,
  });

export const changePrice = (id: string, priceCents: number) =>
  api<SellerArticle>(`${CATALOG}/articles/${id}/price`, {
    method: 'PATCH',
    auth: true,
    body: { priceCents },
  });
