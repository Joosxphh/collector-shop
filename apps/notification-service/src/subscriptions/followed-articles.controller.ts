import { type AuthenticatedUser, CurrentUser, Roles } from '@collector/auth';
import { Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Put } from '@nestjs/common';
import { FollowedArticlesService } from './followed-articles.service';

export interface FollowedArticleResponse {
  articleId: string;
  createdAt: Date;
}

/** US-12 (COL-20) : articles dont l'acheteur connecté suit le prix. */
@Controller('followed-articles')
@Roles('acheteur')
export class FollowedArticlesController {
  constructor(private readonly followed: FollowedArticlesService) {}

  @Get()
  async list(@CurrentUser() user: AuthenticatedUser): Promise<FollowedArticleResponse[]> {
    const articles = await this.followed.list(user.id);
    return articles.map(({ articleId, createdAt }) => ({ articleId, createdAt }));
  }

  @Put(':articleId')
  @HttpCode(204)
  follow(
    @CurrentUser() user: AuthenticatedUser,
    @Param('articleId', new ParseUUIDPipe({ version: '4' })) articleId: string,
  ): Promise<void> {
    return this.followed.follow(user, articleId);
  }

  @Delete(':articleId')
  @HttpCode(204)
  unfollow(
    @CurrentUser() user: AuthenticatedUser,
    @Param('articleId', new ParseUUIDPipe({ version: '4' })) articleId: string,
  ): Promise<void> {
    return this.followed.unfollow(user.id, articleId);
  }
}
