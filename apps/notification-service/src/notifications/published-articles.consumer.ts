import { NOTIFICATION_PUBLISHED_ARTICLES_QUEUE } from '@collector/contracts';
import { deadLetterQueue, MessagingService, QueueConsumer } from '@collector/messaging';
import { Injectable } from '@nestjs/common';
import { type EntityManager, Not } from 'typeorm';
import { Interest } from '../subscriptions/interest.entity';
import { parseArticlePublished } from './article-published';
import { newArticleContent } from './messages';
import { NotifierService, type Recipient } from './notifier.service';

export const PUBLISHED_ARTICLES_DLQ = deadLetterQueue(NOTIFICATION_PUBLISHED_ARTICLES_QUEUE.name);

/** US-11 (COL-19) : annonce un nouvel article aux acheteurs abonnés à sa catégorie. */
@Injectable()
export class PublishedArticlesConsumer extends QueueConsumer {
  constructor(
    messaging: MessagingService,
    private readonly notifier: NotifierService,
  ) {
    super(messaging, NOTIFICATION_PUBLISHED_ARTICLES_QUEUE);
  }

  protected async process(content: Buffer): Promise<void> {
    const { eventId, payload } = parseArticlePublished(content);
    const outcome = await this.notifier.notify(eventId, newArticleContent(payload), (manager) =>
      interestedBuyers(manager, payload.categoryId, payload.sellerId),
    );
    this.logger.log(`Article ${payload.articleId} (${eventId}) : ${JSON.stringify(outcome)}`);
  }
}

/** Abonnés à la catégorie, sauf le vendeur de l'article. */
async function interestedBuyers(
  manager: EntityManager,
  categoryId: string,
  sellerId: string,
): Promise<Recipient[]> {
  const interests = await manager.find(Interest, {
    where: { categoryId, userId: Not(sellerId) },
    relations: { subscriber: true },
  });
  return interests.flatMap(({ subscriber }) =>
    subscriber
      ? [
          {
            userId: subscriber.userId,
            emailAddress: subscriber.emailAddress,
            inApp: subscriber.newArticleInApp,
            email: subscriber.newArticleEmail,
          },
        ]
      : [],
  );
}
