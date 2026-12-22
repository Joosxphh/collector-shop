import { Column, Entity, PrimaryColumn } from 'typeorm';

/** Acceptation de la charte vendeur particulier (US-02), conservée comme preuve. */
@Entity({ name: 'seller_charters' })
export class SellerCharter {
  /** Identifiant Keycloak (claim sub) de l'utilisateur. */
  @PrimaryColumn({
    name: 'user_id',
    type: 'varchar',
    length: 64,
    primaryKeyConstraintName: 'pk_seller_charters',
  })
  userId!: string;

  @Column({ name: 'charter_version', type: 'varchar', length: 32 })
  charterVersion!: string;

  @Column({ name: 'accepted_at', type: 'timestamptz' })
  acceptedAt!: Date;
}
