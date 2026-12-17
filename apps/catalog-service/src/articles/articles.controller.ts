import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import type { Page, PublicArticleResponse } from './article.response';
import { ArticlesService } from './articles.service';
import { ListArticlesQuery } from './dto/list-articles.query';

/** US-04 (COL-12) : catalogue public, consultable sans compte. */
@Controller('articles')
export class ArticlesController {
  constructor(private readonly articles: ArticlesService) {}

  @Get()
  list(@Query() query: ListArticlesQuery): Promise<Page<PublicArticleResponse>> {
    return this.articles.listPublished(query);
  }

  @Get(':id')
  get(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ): Promise<PublicArticleResponse> {
    return this.articles.getPublished(id);
  }
}
