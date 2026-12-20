import { Column, CreateDateColumn, Entity, Index, PrimaryColumn } from 'typeorm';

export const EmailStatus = {
  EN_ATTENTE: 'EN_ATTENTE',
  ENVOYE: 'ENVOYE',
  /** Refusé définitivement par le serveur SMTP, ou toujours en échec au dernier essai. */
  ECHEC: 'ECHEC',
} as const;

export type EmailStatus = (typeof EmailStatus)[keyof typeof EmailStatus];

/** Email à envoyer, enregistré avec les notifications puis envoyé par EmailRelay. */
@Entity({ name: 'emails' })
@Index('uq_emails_event_user', ['eventId', 'userId'], { unique: true })
@Index('idx_emails_pending', ['nextAttemptAt'], { where: `"status" = 'EN_ATTENTE'` })
export class Email {
  /** Sert aussi de Message-ID : il reste le même d'un essai à l'autre. */
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'pk_emails' })
  id!: string;

  @Column({ name: 'event_id', type: 'uuid' })
  eventId!: string;

  @Column({ name: 'user_id', type: 'varchar', length: 64 })
  userId!: string;

  @Column({ type: 'varchar', length: 254 })
  recipient!: string;

  @Column({ type: 'text' })
  subject!: string;

  @Column({ type: 'text' })
  body!: string;

  @Column({ type: 'varchar', length: 16, default: EmailStatus.EN_ATTENTE })
  status!: EmailStatus;

  @Column({ type: 'integer', default: 0 })
  attempts!: number;

  @Column({ name: 'next_attempt_at', type: 'timestamptz', default: () => 'now()' })
  nextAttemptAt!: Date;

  @Column({ name: 'last_error', type: 'text', nullable: true })
  lastError!: string | null;

  @Column({ name: 'sent_at', type: 'timestamptz', nullable: true })
  sentAt!: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
