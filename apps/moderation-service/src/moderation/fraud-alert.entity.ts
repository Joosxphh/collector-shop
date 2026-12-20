import type { FraudReason, FraudSeverity } from '@collector/contracts';
import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { ModerationDecision } from './moderation-decision.entity';
import { PriceChange } from './price-change.entity';

/**
 * Alerte de fraude enregistrée et publiée (fraud.alert). Elle vient soit du contrôle d'un article
 * soumis (US-07), soit d'un changement de prix (US-09).
 */
@Entity({ name: 'fraud_alerts' })
@Index('idx_fraud_alerts_seller', ['sellerId'])
@Check('ck_fraud_alerts_origin', 'num_nonnulls("decision_event_id", "price_change_event_id") = 1')
export class FraudAlert {
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'pk_fraud_alerts' })
  id!: string;

  @Column({ name: 'decision_event_id', type: 'uuid', nullable: true })
  decisionEventId!: string | null;

  @ManyToOne(() => ModerationDecision, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'decision_event_id',
    foreignKeyConstraintName: 'fk_fraud_alerts_decision',
  })
  decision?: ModerationDecision;

  @Column({ name: 'price_change_event_id', type: 'uuid', nullable: true })
  priceChangeEventId!: string | null;

  @ManyToOne(() => PriceChange, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'price_change_event_id',
    foreignKeyConstraintName: 'fk_fraud_alerts_price_change',
  })
  priceChange?: PriceChange;

  @Column({ name: 'article_id', type: 'uuid' })
  articleId!: string;

  @Column({ name: 'seller_id', type: 'varchar', length: 64 })
  sellerId!: string;

  @Column({ type: 'varchar', length: 64 })
  reason!: FraudReason;

  @Column({ type: 'varchar', length: 16 })
  severity!: FraudSeverity;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
