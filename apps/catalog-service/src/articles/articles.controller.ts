import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser } from '../auth/current-user.decorator';
import type { AuthenticatedUser } from '../auth/gateway-identity';
import { Roles } from '../auth/roles.decorator';
import type { Page, PublicArticleResponse, SubmittedArticleResponse } from './article.response';
import { ArticlesService } from './articles.service';
import { ChangePriceDto } from './dto/change-price.dto';
import { CreateArticleDto } from './dto/create-article.dto';
import { ListArticlesQuery } from './dto/list-articles.query';

/**
 * US-04 (COL-12) : catalogue public, consultable sans compte.
 * US-06 (COL-14) : soumission d'un article par un vendeur.
 * US-09 (COL-17) : changement du prix d'un article publié par son vendeur.
 */
@Controller('articles')
export class ArticlesController {
  constructor(private readonly articles: ArticlesService) {}

  @Get()
  list(@Query() query: ListArticlesQuery): Promise<Page<PublicArticleResponse>> {
    return this.articles.listPublished(query);
  }

  @Post()
  @Roles('vendeur')
  submit(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateArticleDto,
  ): Promise<SubmittedArticleResponse> {
    return this.articles.submit(user, dto);
  }

  @Patch(':id/price')
  @Roles('vendeur')
  changePrice(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: ChangePriceDto,
  ): Promise<SubmittedArticleResponse> {
    return this.articles.changePrice(user, id, dto.priceCents);
  }

  @Get(':id')
  get(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ): Promise<PublicArticleResponse> {
    return this.articles.getPublished(id);
  }
}
