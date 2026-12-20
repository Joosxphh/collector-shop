import { EventTypes, NOTIFICATION_PRICE_CHANGES_QUEUE } from '@collector/contracts';
import {
  deadLetterQueue,
  MessagingService,
  parseEnvelope,
  parsePriceChanged,
  QueueConsumer,
} from '@collector/messaging';
import { Injectable } from '@nestjs/common';
import { type EntityManager, Not } from 'typeorm';
import { FollowedArticle } from '../subscriptions/followed-article.entity';
import { priceChangeContent } from './messages';
import { NotifierService, type Recipient } from './notifier.service';

export const PRICE_CHANGES_DLQ = deadLetterQueue(NOTIFICATION_PRICE_CHANGES_QUEUE.name);

/** US-12 (COL-20) : annonce un changement de prix aux acheteurs qui suivent l'article. */
@Injectable()
export class PriceChangesConsumer extends QueueConsumer {
  constructor(
    messaging: MessagingService,
    private readonly notifier: NotifierService,
  ) {
    super(messaging, NOTIFICATION_PRICE_CHANGES_QUEUE);
  }

  protected async process(content: Buffer): Promise<void> {
    const { eventId, payload } = parsePriceChanged(
      parseEnvelope(content, [EventTypes.ARTICLE_PRICE_CHANGED]),
    );
    const outcome = await this.notifier.notify(eventId, priceChangeContent(payload), (manager) =>
      followers(manager, payload.articleId, payload.sellerId),
    );
    this.logger.log(`Prix de ${payload.articleId} (${eventId}) : ${JSON.stringify(outcome)}`);
  }
}

/** Acheteurs qui suivent l'article, sauf son vendeur. */
async function followers(
  manager: EntityManager,
  articleId: string,
  sellerId: string,
): Promise<Recipient[]> {
  const followed = await manager.find(FollowedArticle, {
    where: { articleId, userId: Not(sellerId) },
    relations: { subscriber: true },
  });
  return followed.flatMap(({ subscriber }) =>
    subscriber
      ? [
          {
            userId: subscriber.userId,
            emailAddress: subscriber.emailAddress,
            inApp: subscriber.priceChangeInApp,
            email: subscriber.priceChangeEmail,
          },
        ]
      : [],
  );
}
