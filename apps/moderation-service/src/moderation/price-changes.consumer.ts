import { EventTypes, MODERATION_PRICE_CHANGES_QUEUE } from '@collector/contracts';
import {
  deadLetterQueue,
  MessagingService,
  parseEnvelope,
  parsePriceChanged,
  QueueConsumer,
} from '@collector/messaging';
import { Injectable } from '@nestjs/common';
import { PriceChangesService } from './price-changes.service';

export const PRICE_CHANGES_DLQ = deadLetterQueue(MODERATION_PRICE_CHANGES_QUEUE.name);

/** Consommateur de article.price_changed (US-09) ; essais et acquittement : QueueConsumer. */
@Injectable()
export class PriceChangesConsumer extends QueueConsumer {
  constructor(
    messaging: MessagingService,
    private readonly priceChanges: PriceChangesService,
  ) {
    super(messaging, MODERATION_PRICE_CHANGES_QUEUE);
  }

  protected async process(content: Buffer): Promise<void> {
    const event = parsePriceChanged(parseEnvelope(content, [EventTypes.ARTICLE_PRICE_CHANGED]));
    const outcome = await this.priceChanges.analyse(event);
    this.logger.log(`Prix de ${event.payload.articleId} (${event.eventId}) : ${outcome}`);
  }
}
