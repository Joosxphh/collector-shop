import type { EventTypes } from './event-types';

/** Montant exprimé en centimes pour éviter les erreurs d'arrondi. */
export interface Money {
  amountInCents: number;
  currency: 'EUR';
}

export interface ArticleSubmittedPayload {
  articleId: string;
  sellerId: string;
  title: string;
  description: string;
  categoryId: string;
  photoUrls: string[];
  price: Money;
}

/** Motifs de rejet des contrôles automatiques (US-07, US-08). */
export const RejectionReasons = {
  DESCRIPTION_TROP_COURTE: 'DESCRIPTION_TROP_COURTE',
  PHOTO_MANQUANTE: 'PHOTO_MANQUANTE',
  PRIX_INVALIDE: 'PRIX_INVALIDE',
  COORDONNEES_PERSONNELLES: 'COORDONNEES_PERSONNELLES',
} as const;

export type RejectionReason = (typeof RejectionReasons)[keyof typeof RejectionReasons];

/** Motifs d'alerte de fraude. */
export const FraudReasons = {
  /** Prix très supérieur à ceux de la catégorie : l'article passe en revue manuelle (US-07). */
  PRIX_ANORMAL: 'PRIX_ANORMAL',
  /** Changement de prix trop important sur un article publié (US-09). */
  VARIATION_PRIX_ANORMALE: 'VARIATION_PRIX_ANORMALE',
} as const;

export type FraudReason = (typeof FraudReasons)[keyof typeof FraudReasons];

export interface ArticleApprovedPayload {
  articleId: string;
  /** Modérateur, ou identifiant du contrôle automatique. */
  moderatorId: string;
}

export interface ArticleRejectedPayload {
  articleId: string;
  moderatorId: string;
  /**
   * Tous les motifs du rejet (au moins un) : RejectionReasons pour les contrôles
   * automatiques. Type ouvert : un consommateur doit accepter un motif qu'il ne connaît pas.
   */
  reasons: string[];
}

/** Article à examiner par un modérateur : aucune décision n'est encore prise. */
export interface ArticleReviewRequiredPayload {
  articleId: string;
  /** Raisons de la mise en revue (au moins une), par exemple PRIX_ANORMAL. */
  reasons: string[];
}

/** Article visible dans le catalogue, avec de quoi notifier les acheteurs (US-11). */
export interface ArticlePublishedPayload {
  articleId: string;
  sellerId: string;
  title: string;
  categoryId: string;
  price: Money;
  publishedAt: string;
}

/** Prix d'un article publié modifié par son vendeur (US-09). */
export interface ArticlePriceChangedPayload {
  articleId: string;
  sellerId: string;
  title: string;
  previousPrice: Money;
  newPrice: Money;
}

export type FraudSeverity = 'low' | 'medium' | 'high';

export interface FraudAlertPayload {
  sellerId: string;
  articleId?: string;
  severity: FraudSeverity;
  reason: string;
}

/** Association entre chaque type d'événement et la forme de son payload. */
export interface EventPayloadMap {
  [EventTypes.ARTICLE_SUBMITTED]: ArticleSubmittedPayload;
  [EventTypes.ARTICLE_APPROVED]: ArticleApprovedPayload;
  [EventTypes.ARTICLE_REJECTED]: ArticleRejectedPayload;
  [EventTypes.ARTICLE_REVIEW_REQUIRED]: ArticleReviewRequiredPayload;
  [EventTypes.ARTICLE_PUBLISHED]: ArticlePublishedPayload;
  [EventTypes.ARTICLE_PRICE_CHANGED]: ArticlePriceChangedPayload;
  [EventTypes.FRAUD_ALERT]: FraudAlertPayload;
}
