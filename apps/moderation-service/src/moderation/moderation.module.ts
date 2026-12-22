import { MessagingModule, OutboxModule } from '@collector/messaging';
import { Module } from '@nestjs/common';
import { ModerationService } from './moderation.service';
import { PriceChangesConsumer } from './price-changes.consumer';
import { PriceChangesService } from './price-changes.service';
import { SubmittedArticlesConsumer } from './submitted-articles.consumer';

/** Contrôle des articles soumis (US-07) et des changements de prix (US-09), reçus par RabbitMQ. */
@Module({
  imports: [MessagingModule, OutboxModule],
  providers: [
    ModerationService,
    SubmittedArticlesConsumer,
    PriceChangesService,
    PriceChangesConsumer,
  ],
})
export class ModerationModule {}
