import type { AuthenticatedUser } from '@collector/auth';
import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Interest } from './interest.entity';
import { registerSubscriber } from './preferences.service';

/**
 * Centres d'intérêt. La catégorie n'est pas vérifiée : elle appartient au catalogue, et les
 * services n'échangent que par événements (ADR 0006). Une catégorie inconnue ne produit rien.
 */
@Injectable()
export class InterestsService {
  constructor(private readonly dataSource: DataSource) {}

  list(userId: string): Promise<Interest[]> {
    return this.dataSource.manager.find(Interest, {
      where: { userId },
      order: { createdAt: 'ASC', categoryId: 'ASC' },
    });
  }

  /** Idempotent : s'abonner deux fois ne change rien. */
  async add(user: AuthenticatedUser, categoryId: string): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      await registerSubscriber(manager, user);
      await manager
        .createQueryBuilder()
        .insert()
        .into(Interest)
        .values({ categoryId, userId: user.id })
        .orIgnore()
        .execute();
    });
  }

  async remove(userId: string, categoryId: string): Promise<void> {
    await this.dataSource.manager.delete(Interest, { categoryId, userId });
  }
}
