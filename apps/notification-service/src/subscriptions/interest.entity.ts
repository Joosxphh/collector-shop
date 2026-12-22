import { CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { Subscriber } from './subscriber.entity';

/** Centre d'intérêt : catégorie du catalogue suivie par un acheteur (US-10). */
@Entity({ name: 'interests' })
@Index('idx_interests_user', ['userId'])
export class Interest {
  @PrimaryColumn({
    name: 'category_id',
    type: 'uuid',
    primaryKeyConstraintName: 'pk_interests',
  })
  categoryId!: string;

  @PrimaryColumn({
    name: 'user_id',
    type: 'varchar',
    length: 64,
    primaryKeyConstraintName: 'pk_interests',
  })
  userId!: string;

  @ManyToOne(() => Subscriber, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: 'fk_interests_subscriber' })
  subscriber?: Subscriber;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
