import {
  BeforeInsert,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { newId } from '../common/uuid-primary-key';
import { Article } from './article.entity';

/** Historique des prix d'un article (prix initial, puis chaque changement). Centimes d'euro. */
@Entity({ name: 'price_history' })
@Index('idx_price_history_article', ['articleId', 'changedAt'])
export class PriceHistory {
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'pk_price_history' })
  id!: string;

  @Column({ name: 'article_id', type: 'uuid' })
  articleId!: string;

  @ManyToOne(() => Article, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'article_id', foreignKeyConstraintName: 'fk_price_history_article' })
  article?: Article;

  @Column({ name: 'price_cents', type: 'integer' })
  priceCents!: number;

  @Column({ name: 'shipping_cents', type: 'integer' })
  shippingCents!: number;

  @CreateDateColumn({ name: 'changed_at', type: 'timestamptz' })
  changedAt!: Date;

  @BeforeInsert()
  assignId(): void {
    this.id ??= newId();
  }
}
