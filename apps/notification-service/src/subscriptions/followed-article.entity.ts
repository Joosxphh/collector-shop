import { CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { Subscriber } from './subscriber.entity';

/** Article dont un acheteur suit le prix (US-12). */
@Entity({ name: 'followed_articles' })
@Index('idx_followed_articles_user', ['userId'])
export class FollowedArticle {
  @PrimaryColumn({
    name: 'article_id',
    type: 'uuid',
    primaryKeyConstraintName: 'pk_followed_articles',
  })
  articleId!: string;

  @PrimaryColumn({
    name: 'user_id',
    type: 'varchar',
    length: 64,
    primaryKeyConstraintName: 'pk_followed_articles',
  })
  userId!: string;

  @ManyToOne(() => Subscriber, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: 'fk_followed_articles_subscriber' })
  subscriber?: Subscriber;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
