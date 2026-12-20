import { Module } from '@nestjs/common';
import { MessagingModule } from './messaging.module';
import { OutboxRelay } from './outbox-relay.service';

/**
 * Relais de l'outbox (ADR 0012). Le service doit fournir une DataSource TypeORM
 * (TypeOrmModule.forRoot) dont les entités comprennent OutboxEvent, et créer la table
 * outbox_events dans son schéma par une migration.
 */
@Module({
  imports: [MessagingModule],
  providers: [OutboxRelay],
  exports: [OutboxRelay],
})
export class OutboxModule {}
