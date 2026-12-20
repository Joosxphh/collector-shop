import type { FraudReason, FraudSeverity } from '@collector/contracts';
import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { ModerationDecision } from './moderation-decision.entity';

/** Alerte de fraude enregistrée et publiée (fraud.alert) lors d'une mise en revue. */
@Entity({ name: 'fraud_alerts' })
@Index('idx_fraud_alerts_seller', ['sellerId'])
export class FraudAlert {
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'pk_fraud_alerts' })
  id!: string;

  @Column({ name: 'decision_event_id', type: 'uuid' })
  decisionEventId!: string;

  @ManyToOne(() => ModerationDecision, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'decision_event_id',
    foreignKeyConstraintName: 'fk_fraud_alerts_decision',
  })
  decision?: ModerationDecision;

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
