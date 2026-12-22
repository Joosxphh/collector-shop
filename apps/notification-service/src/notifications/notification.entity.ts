import { Column, CreateDateColumn, Entity, Index, PrimaryColumn } from 'typeorm';

export const NotificationType = {
  NOUVEL_ARTICLE: 'NOUVEL_ARTICLE',
  CHANGEMENT_PRIX: 'CHANGEMENT_PRIX',
} as const;

export type NotificationType = (typeof NotificationType)[keyof typeof NotificationType];

/** Notification affichée dans l'espace de l'acheteur (canal « application »). */
@Entity({ name: 'notifications' })
@Index('uq_notifications_event_user', ['eventId', 'userId'], { unique: true })
@Index('idx_notifications_user', ['userId', 'createdAt'])
export class Notification {
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'pk_notifications' })
  id!: string;

  /** Événement à l'origine de la notification. */
  @Column({ name: 'event_id', type: 'uuid' })
  eventId!: string;

  @Column({ name: 'user_id', type: 'varchar', length: 64 })
  userId!: string;

  @Column({ type: 'varchar', length: 32 })
  type!: NotificationType;

  @Column({ name: 'article_id', type: 'uuid' })
  articleId!: string;

  @Column({ name: 'article_title', type: 'text' })
  articleTitle!: string;

  @Column({ type: 'text' })
  message!: string;

  @Column({ name: 'read_at', type: 'timestamptz', nullable: true })
  readAt!: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
