import { MODERATION_ARTICLES_QUEUE } from '@collector/contracts';
import { deadLetterQueue, MessagingService, QueueConsumer } from '@collector/messaging';
import { Injectable } from '@nestjs/common';
import { parseArticleSubmitted } from './article-submitted';
import { ModerationService } from './moderation.service';

export const SUBMITTED_ARTICLES_DLQ = deadLetterQueue(MODERATION_ARTICLES_QUEUE.name);

/** Consommateur de article.submitted (US-07) ; essais et acquittement : QueueConsumer. */
@Injectable()
export class SubmittedArticlesConsumer extends QueueConsumer {
  constructor(
    messaging: MessagingService,
    private readonly moderation: ModerationService,
  ) {
    super(messaging, MODERATION_ARTICLES_QUEUE);
  }

  protected async process(content: Buffer): Promise<void> {
    const event = parseArticleSubmitted(content);
    const outcome = await this.moderation.review(event);
    this.logger.log(`Article ${event.payload.articleId} (${event.eventId}) : ${outcome}`);
  }
}
