import type { Shop } from './shop.entity';

/**
 * Badge affiché sur chaque boutique (US-05). Collector.shop est une place de marché entre
 * particuliers : tous les vendeurs le sont, le badge est donc constant pour l'instant.
 */
export const PRIVATE_SELLER_BADGE = 'Vendeur particulier';

export interface ShopResponse {
  id: string;
  sellerId: string;
  name: string;
  description: string | null;
  badge: typeof PRIVATE_SELLER_BADGE;
  createdAt: Date;
}

export function toShopResponse(shop: Shop): ShopResponse {
  return {
    id: shop.id,
    sellerId: shop.sellerId,
    name: shop.name,
    description: shop.description,
    badge: PRIVATE_SELLER_BADGE,
    createdAt: shop.createdAt,
  };
}
