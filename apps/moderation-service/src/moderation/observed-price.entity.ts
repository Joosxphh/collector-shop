import { Check, Column, CreateDateColumn, Entity, Index, PrimaryColumn } from 'typeorm';

/**
 * Prix d'un article approuvé, base du calcul de la médiane de sa catégorie. Les prix rejetés
 * ou en revue ne comptent pas : ils fausseraient la référence.
 */
@Entity({ name: 'observed_prices' })
@Index('idx_observed_prices_category', ['categoryId', 'priceCents'])
@Check('ck_observed_prices_positive', '"price_cents" > 0')
export class ObservedPrice {
  @PrimaryColumn({
    name: 'article_id',
    type: 'uuid',
    primaryKeyConstraintName: 'pk_observed_prices',
  })
  articleId!: string;

  @Column({ name: 'category_id', type: 'uuid' })
  categoryId!: string;

  @Column({ name: 'price_cents', type: 'integer' })
  priceCents!: number;

  @CreateDateColumn({ name: 'observed_at', type: 'timestamptz' })
  observedAt!: Date;
}
