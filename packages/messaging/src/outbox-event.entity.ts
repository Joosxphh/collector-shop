import type { CollectorEvent } from '@collector/contracts';
import { Column, CreateDateColumn, Entity, Index, PrimaryColumn } from 'typeorm';

/**
 * Événement en attente de publication (pattern outbox, ADR 0012). Écrit dans la même
 * transaction que le changement métier qui l'a produit, puis publié par le relais.
 */
@Entity({ name: 'outbox_events' })
@Index('idx_outbox_events_pending', ['createdAt'], { where: '"published_at" IS NULL' })
export class OutboxEvent {
  /** Identique à l'eventId de l'enveloppe. */
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'pk_outbox_events' })
  id!: string;

  /** Type d'événement, utilisé comme clé de routage. */
  @Column({ type: 'varchar', length: 64 })
  type!: string;

  /** Enveloppe complète, publiée telle quelle. */
  @Column({ type: 'jsonb' })
  envelope!: CollectorEvent;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  /** Date de confirmation par le broker ; null tant que l'événement est en attente. */
  @Column({ name: 'published_at', type: 'timestamptz', nullable: true })
  publishedAt!: Date | null;

  @Column({ type: 'integer', default: 0 })
  attempts!: number;

  @Column({ name: 'last_error', type: 'text', nullable: true })
  lastError!: string | null;
}
