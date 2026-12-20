import { MessagingModule } from '@collector/messaging';
import { Module } from '@nestjs/common';
import { EmailsModule } from '../emails/emails.module';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { NotifierService } from './notifier.service';
import { PublishedArticlesConsumer } from './published-articles.consumer';

/** Notifications créées à partir des événements du catalogue, et leur lecture. */
@Module({
  imports: [MessagingModule, EmailsModule],
  controllers: [NotificationsController],
  providers: [NotificationsService, NotifierService, PublishedArticlesConsumer],
})
export class NotificationsModule {}
