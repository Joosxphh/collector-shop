import { MessagingModule, OutboxModule } from '@collector/messaging';
import { Module } from '@nestjs/common';
import { ModerationService } from './moderation.service';
import { SubmittedArticlesConsumer } from './submitted-articles.consumer';

/** Contrôle automatique des articles soumis (US-07), reçus par RabbitMQ. */
@Module({
  imports: [MessagingModule, OutboxModule],
  providers: [ModerationService, SubmittedArticlesConsumer],
})
export class ModerationModule {}
