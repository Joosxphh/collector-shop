import { Column, CreateDateColumn, Entity, Index, PrimaryColumn } from 'typeorm';
import { ModerationOutcome } from './moderation-rules';

/**
 * Résultat du contrôle automatique d'un article soumis. Le contenu de l'annonce n'est pas
 * conservé : il peut contenir des données personnelles.
 */
@Entity({ name: 'decisions' })
@Index('idx_decisions_article', ['articleId'])
export class ModerationDecision {
  /** eventId de article.submitted : un événement donne une seule décision (idempotence). */
  @PrimaryColumn({ name: 'event_id', type: 'uuid', primaryKeyConstraintName: 'pk_decisions' })
  eventId!: string;

  @Column({ name: 'article_id', type: 'uuid' })
  articleId!: string;

  @Column({ name: 'seller_id', type: 'varchar', length: 64 })
  sellerId!: string;

  @Column({ name: 'category_id', type: 'uuid' })
  categoryId!: string;

  @Column({ type: 'enum', enum: ModerationOutcome, enumName: 'moderation_outcome' })
  outcome!: ModerationOutcome;

  /** Motifs du rejet ou de la mise en revue ; vide pour une approbation. */
  @Column({ type: 'text', array: true })
  reasons!: string[];

  @Column({ name: 'price_cents', type: 'integer' })
  priceCents!: number;

  /** Médiane de la catégorie au moment du contrôle ; null si elle n'était pas représentative. */
  @Column({ name: 'median_cents', type: 'double precision', nullable: true })
  medianCents!: number | null;

  @CreateDateColumn({ name: 'decided_at', type: 'timestamptz' })
  decidedAt!: Date;
}
