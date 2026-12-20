import { IsOptional, IsUUID } from 'class-validator';
import { ListArticlesQuery } from './list-articles.query';

/** Paramètres de GET /shops/mine/articles : ?shopId=<uuid>&page=1&limit=20 */
export class SellerArticlesQuery extends ListArticlesQuery {
  @IsOptional()
  @IsUUID('4')
  shopId?: string;
}
