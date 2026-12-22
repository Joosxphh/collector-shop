import {
  BeforeInsert,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { newId } from '../common/uuid-primary-key';

/** Boutique d'un vendeur ; un vendeur peut en avoir plusieurs (US-05). */
@Entity({ name: 'shops' })
@Index('uq_shops_seller_name', ['sellerId', 'name'], { unique: true })
export class Shop {
  @PrimaryColumn({ type: 'uuid', primaryKeyConstraintName: 'pk_shops' })
  id!: string;

  /** Identifiant Keycloak (claim sub) du vendeur propriétaire. */
  @Column({ name: 'seller_id', type: 'varchar', length: 64 })
  sellerId!: string;

  @Column({ type: 'varchar', length: 100 })
  name!: string;

  @Column({ type: 'text', nullable: true })
  description!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;

  @BeforeInsert()
  assignId(): void {
    this.id ??= newId();
  }
}
