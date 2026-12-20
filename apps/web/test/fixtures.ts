import type { PublicArticle, SellerArticle } from '@/lib/catalog';

export const CATEGORY = { id: '3f1c2b9a-4d5e-4f60-8a7b-9c0d1e2f3a4b', name: 'Vinyles' };

export const ARTICLE: PublicArticle = {
  id: '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d',
  title: 'Vinyle original 1977',
  description: 'Pressage original, pochette en très bon état.',
  priceCents: 12_000,
  shippingCents: 800,
  photoUrls: ['https://images.collector.test/vinyle.jpg'],
  categoryId: CATEGORY.id,
  shopId: 'shop-1',
  shopName: 'Vintage 80s',
  sellerBadge: 'Vendeur particulier',
  publishedAt: '2026-12-01T10:00:00Z',
};

export const SELLER_ARTICLE: SellerArticle = {
  ...ARTICLE,
  status: 'PUBLIE',
  rejectionReasons: [],
  createdAt: '2026-11-30T10:00:00Z',
};

export const page = <T>(items: T[], extra: object = {}) => ({
  items,
  page: 1,
  limit: 12,
  total: items.length,
  totalPages: 1,
  ...extra,
});
