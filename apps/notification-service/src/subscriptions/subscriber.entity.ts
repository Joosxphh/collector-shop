import { Column, Entity, PrimaryColumn } from 'typeorm';

/**
 * Acheteur ayant réglé ses notifications : canaux choisis par type de notification. L'email est
 * désactivé par défaut, il demande un accord explicite.
 */
@Entity({ name: 'subscribers' })
export class Subscriber {
  /** Identifiant Keycloak (claim sub). */
  @PrimaryColumn({
    name: 'user_id',
    type: 'varchar',
    length: 64,
    primaryKeyConstraintName: 'pk_subscribers',
  })
  userId!: string;

  /** Adresse lue dans le jeton à la dernière modification des abonnements ou des préférences. */
  @Column({ name: 'email_address', type: 'varchar', length: 254, nullable: true })
  emailAddress!: string | null;

  @Column({ name: 'new_article_in_app', type: 'boolean', default: true })
  newArticleInApp!: boolean;

  @Column({ name: 'new_article_email', type: 'boolean', default: false })
  newArticleEmail!: boolean;

  @Column({ name: 'price_change_in_app', type: 'boolean', default: true })
  priceChangeInApp!: boolean;

  @Column({ name: 'price_change_email', type: 'boolean', default: false })
  priceChangeEmail!: boolean;
}
