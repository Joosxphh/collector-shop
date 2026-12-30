import { CreateCategories1797512221910 } from './1797512221910-CreateCategories';
import { CreateShops1797512500000 } from './1797512500000-CreateShops';
import { CreateArticles1797513000000 } from './1797513000000-CreateArticles';
import { CreateOutbox1797600000000 } from './1797600000000-CreateOutbox';
import { AddArticleModeration1797700000000 } from './1797700000000-AddArticleModeration';
import { RejectionReasons1797800000000 } from './1797800000000-RejectionReasons';
import { SellerCharters1797900000000 } from './1797900000000-SellerCharters';
import { ArticleIdempotencyKey1798200000000 } from './1798200000000-ArticleIdempotencyKey';

/** Migrations versionnées, dans l'ordre d'application. */
export const CATALOG_MIGRATIONS = [
  CreateCategories1797512221910,
  CreateShops1797512500000,
  CreateArticles1797513000000,
  CreateOutbox1797600000000,
  AddArticleModeration1797700000000,
  RejectionReasons1797800000000,
  SellerCharters1797900000000,
  ArticleIdempotencyKey1798200000000,
];
