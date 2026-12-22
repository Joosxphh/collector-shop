import { CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';

/**
 * Événement déjà traité (idempotence). Sans lui, une nouvelle livraison notifierait les
 * acheteurs abonnés entre les deux, ou ceux qui ont changé de préférences.
 */
@Entity({ name: 'processed_events' })
export class ProcessedEvent {
  @PrimaryColumn({
    name: 'event_id',
    type: 'uuid',
    primaryKeyConstraintName: 'pk_processed_events',
  })
  eventId!: string;

  @CreateDateColumn({ name: 'processed_at', type: 'timestamptz' })
  processedAt!: Date;
}
