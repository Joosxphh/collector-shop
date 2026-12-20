import { EventTypes } from '@collector/contracts';
import { deadLetterQueue, MessagingService, QueueConsumer } from '@collector/messaging';
import { Injectable } from '@nestjs/common';
import { parseArticleSubmitted } from './article-submitted';
import { ModerationService } from './moderation.service';

/** File durable des articles à contrôler. */
export const SUBMITTED_ARTICLES_QUEUE = 'moderation.articles';
export const SUBMITTED_ARTICLES_DLQ = deadLetterQueue(SUBMITTED_ARTICLES_QUEUE);

/** Consommateur de article.submitted (US-07) ; essais et acquittement : QueueConsumer. */
@Injectable()
export class SubmittedArticlesConsumer extends QueueConsumer {
  constructor(
    messaging: MessagingService,
    private readonly moderation: ModerationService,
  ) {
    super(messaging, {
      name: SUBMITTED_ARTICLES_QUEUE,
      bindings: [EventTypes.ARTICLE_SUBMITTED],
    });
  }

  protected async process(content: Buffer): Promise<void> {
    const event = parseArticleSubmitted(content);
    const outcome = await this.moderation.review(event);
    this.logger.log(`Article ${event.payload.articleId} (${event.eventId}) : ${outcome}`);
  }
}
