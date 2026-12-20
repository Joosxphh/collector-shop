import { Column, CreateDateColumn, Entity, Index, PrimaryColumn } from 'typeorm';

/** Changement de prix d'un article publié, analysé par la détection de fraude (US-09). */
@Entity({ name: 'price_changes' })
@Index('idx_price_changes_article', ['articleId', 'changedAt'])
export class PriceChange {
  /** eventId de article.price_changed : un événement n'est analysé qu'une fois (idempotence). */
  @PrimaryColumn({ name: 'event_id', type: 'uuid', primaryKeyConstraintName: 'pk_price_changes' })
  eventId!: string;

  @Column({ name: 'article_id', type: 'uuid' })
  articleId!: string;

  @Column({ name: 'seller_id', type: 'varchar', length: 64 })
  sellerId!: string;

  @Column({ name: 'previous_price_cents', type: 'integer' })
  previousPriceCents!: number;

  @Column({ name: 'new_price_cents', type: 'integer' })
  newPriceCents!: number;

  /** Variation supérieure au seuil en vigueur au moment de l'analyse. */
  @Column({ type: 'boolean' })
  suspicious!: boolean;

  /** Date du changement dans le catalogue. */
  @Column({ name: 'changed_at', type: 'timestamptz' })
  changedAt!: Date;

  @CreateDateColumn({ name: 'analysed_at', type: 'timestamptz' })
  analysedAt!: Date;
}
