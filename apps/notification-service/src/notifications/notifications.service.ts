import { Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, IsNull } from 'typeorm';
import type { ListNotificationsQuery } from './dto/list-notifications.query';
import { Notification, type NotificationType } from './notification.entity';

export interface NotificationResponse {
  id: string;
  type: NotificationType;
  articleId: string;
  articleTitle: string;
  message: string;
  createdAt: Date;
  readAt: Date | null;
}

export interface NotificationsPage {
  items: NotificationResponse[];
  page: number;
  limit: number;
  total: number;
  /** Notifications non lues, toutes pages confondues. */
  unread: number;
}

/** Notifications de l'acheteur connecté. Il ne voit et ne modifie que les siennes. */
@Injectable()
export class NotificationsService {
  constructor(private readonly dataSource: DataSource) {}

  async list(userId: string, query: ListNotificationsQuery): Promise<NotificationsPage> {
    const { page, limit } = query;
    const repository = this.dataSource.getRepository(Notification);
    const [[items, total], unread] = await Promise.all([
      repository.findAndCount({
        where: { userId, ...(query.unread ? { readAt: IsNull() } : {}) },
        order: { createdAt: 'DESC', id: 'ASC' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      repository.countBy({ userId, readAt: IsNull() }),
    ]);
    return { items: items.map(toResponse), page, limit, total, unread };
  }

  /** Idempotent : la date de première lecture est conservée. 404 si elle est à un autre. */
  async markAsRead(userId: string, id: string): Promise<NotificationResponse> {
    const repository = this.dataSource.getRepository(Notification);
    await repository.update({ id, userId, readAt: IsNull() }, { readAt: new Date() });
    const notification = await repository.findOneBy({ id, userId });
    if (!notification) {
      throw new NotFoundException('Notification introuvable');
    }
    return toResponse(notification);
  }
}

function toResponse(notification: Notification): NotificationResponse {
  const { id, type, articleId, articleTitle, message, createdAt, readAt } = notification;
  return { id, type, articleId, articleTitle, message, createdAt, readAt };
}
