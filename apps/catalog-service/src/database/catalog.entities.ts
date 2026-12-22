import { OutboxEvent } from '@collector/messaging';
import { Article } from '../articles/article.entity';
import { PriceHistory } from '../articles/price-history.entity';
import { Category } from '../categories/category.entity';
import { SellerCharter } from '../sellers/seller-charter.entity';
import { Shop } from '../shops/shop.entity';

/** Entités TypeORM du catalog-service (liste explicite, sans motif de fichiers). */
export const CATALOG_ENTITIES = [Category, Shop, Article, PriceHistory, SellerCharter, OutboxEvent];
