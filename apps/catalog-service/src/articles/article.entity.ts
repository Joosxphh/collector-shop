import {
  BeforeInsert,
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Category } from '../categories/category.entity';
import { newId } from '../common/uuid-primary-key';
import { Shop } from '../shops/shop.entity';
import { ArticleStatus } from './article-status';

/** Article mis en vente. Montants en centimes d'euro (entiers), jamais en flottants. */
@Entity({ name: 'articles' })
@Index('idx_articles_status_category', ['status', 'categoryId'])
@Index('idx_articles_shop', ['shopId'])
@Index('uq_articles_idempotency_key', ['sellerId', 'idempotencyKey'], {
  unique: true,
  where: '"idempotency_key" IS NOT NULL',
})
@Check('ck_articles_price_positive', '"price_cents" > 0')
@Check('ck_articles_shipping_not_negative', '"shipping_cents" >= 0')
@Check('ck_articles_has_photo', 'cardinality("photo_urls") >= 1')
export class Article {
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'pk_articles' })
  id!: string;

  @Column({ name: 'shop_id', type: 'uuid' })
  shopId!: string;

  @ManyToOne(() => Shop, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'shop_id', foreignKeyConstraintName: 'fk_articles_shop' })
  shop?: Shop;

  /** Vendeur propriétaire (copie de shops.seller_id), pour les événements et les contrôles. */
  @Column({ name: 'seller_id', type: 'varchar', length: 64 })
  sellerId!: string;

  @Column({ name: 'category_id', type: 'uuid' })
  categoryId!: string;

  @ManyToOne(() => Category, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'category_id', foreignKeyConstraintName: 'fk_articles_category' })
  category?: Category;

  @Column({ type: 'varchar', length: 120 })
  title!: string;

  @Column({ type: 'text' })
  description!: string;

  @Column({ name: 'price_cents', type: 'integer' })
  priceCents!: number;

  @Column({ name: 'shipping_cents', type: 'integer' })
  shippingCents!: number;

  @Column({ name: 'photo_urls', type: 'text', array: true })
  photoUrls!: string[];

  @Column({
    type: 'enum',
    enum: ArticleStatus,
    enumName: 'article_status',
    default: ArticleStatus.SOUMIS,
  })
  status!: ArticleStatus;

  @Column({ name: 'published_at', type: 'timestamptz', nullable: true })
  publishedAt!: Date | null;

  /** Décision de modération (COL-15) : date, modérateur et, en cas de rejet, motifs. */
  @Column({ name: 'moderated_at', type: 'timestamptz', nullable: true })
  moderatedAt!: Date | null;

  @Column({ name: 'moderator_id', type: 'varchar', length: 64, nullable: true })
  moderatorId!: string | null;

  @Column({ name: 'rejection_reasons', type: 'text', array: true, nullable: true })
  rejectionReasons!: string[] | null;

  /** Clé envoyée par le client à la soumission (Idempotency-Key), unique pour un vendeur. */
  @Column({ name: 'idempotency_key', type: 'varchar', length: 64, nullable: true })
  idempotencyKey!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;

  @BeforeInsert()
  assignId(): void {
    this.id ??= newId();
  }
}
