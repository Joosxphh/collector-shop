import { type AuthenticatedUser, CurrentUser, Roles } from '@collector/auth';
import { Controller, Get, Query } from '@nestjs/common';
import type { Page, SellerArticleResponse } from './article.response';
import { ArticlesService } from './articles.service';
import { SellerArticlesQuery } from './dto/seller-articles.query';

/**
 * Articles du vendeur connecté, avec leur statut de modération et les motifs de rejet.
 * Sous /shops : à la gateway, /articles est une route publique, sans identité.
 */
@Controller('shops/mine/articles')
@Roles('vendeur')
export class SellerArticlesController {
  constructor(private readonly articles: ArticlesService) {}

  @Get()
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: SellerArticlesQuery,
  ): Promise<Page<SellerArticleResponse>> {
    return this.articles.listMine(user.id, query);
  }
}
