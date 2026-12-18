import { Module } from '@nestjs/common';
import { MessagingModule } from '../messaging/messaging.module';
import { OutboxModule } from '../outbox/outbox.module';
import { ModerationResultsConsumer } from './moderation-results.consumer';
import { ModerationResultsService } from './moderation-results.service';

/** Cycle de modération (COL-15) : décisions de moderation-service reçues par RabbitMQ. */
@Module({
  imports: [MessagingModule, OutboxModule],
  providers: [ModerationResultsService, ModerationResultsConsumer],
})
export class ModerationModule {}
