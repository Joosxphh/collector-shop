import { deadLetterQueue, MessagingService, QueueConsumer } from '@collector/messaging';
import { Injectable } from '@nestjs/common';
import { MODERATION_RESULT_TYPES, parseModerationResult } from './moderation-result';
import { ModerationResultsService } from './moderation-results.service';

/** File durable du catalogue pour les résultats de modération. */
export const MODERATION_RESULTS_QUEUE = 'catalog.moderation-results';
export const MODERATION_RESULTS_DLQ = deadLetterQueue(MODERATION_RESULTS_QUEUE);

/** Consommateur des résultats de modération (COL-15) ; essais et acquittement : QueueConsumer. */
@Injectable()
export class ModerationResultsConsumer extends QueueConsumer {
  constructor(
    messaging: MessagingService,
    private readonly results: ModerationResultsService,
  ) {
    super(messaging, { name: MODERATION_RESULTS_QUEUE, bindings: MODERATION_RESULT_TYPES });
  }

  protected async process(content: Buffer): Promise<void> {
    const event = parseModerationResult(content);
    if ((await this.results.apply(event)) === 'already-applied') {
      this.logger.log(`${event.type} ${event.eventId} déjà appliqué : ignoré`);
    }
  }
}
