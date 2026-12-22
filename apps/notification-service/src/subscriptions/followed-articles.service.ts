import type { AuthenticatedUser } from '@collector/auth';
import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { FollowedArticle } from './followed-article.entity';
import { registerSubscriber } from './preferences.service';

/** Articles suivis. Comme pour les catégories, l'existence de l'article n'est pas vérifiée. */
@Injectable()
export class FollowedArticlesService {
  constructor(private readonly dataSource: DataSource) {}

  list(userId: string): Promise<FollowedArticle[]> {
    return this.dataSource.manager.find(FollowedArticle, {
      where: { userId },
      order: { createdAt: 'DESC', articleId: 'ASC' },
    });
  }

  /** Idempotent : suivre deux fois un article ne change rien. */
  async follow(user: AuthenticatedUser, articleId: string): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      await registerSubscriber(manager, user);
      await manager
        .createQueryBuilder()
        .insert()
        .into(FollowedArticle)
        .values({ articleId, userId: user.id })
        .orIgnore()
        .execute();
    });
  }

  async unfollow(userId: string, articleId: string): Promise<void> {
    await this.dataSource.manager.delete(FollowedArticle, { articleId, userId });
  }
}
