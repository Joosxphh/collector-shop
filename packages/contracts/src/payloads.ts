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
  price: Money;
}

export interface ArticleApprovedPayload {
  articleId: string;
  moderatorId: string;
}

export interface ArticleRejectedPayload {
  articleId: string;
  moderatorId: string;
  reason: string;
}

export interface ArticlePublishedPayload {
  articleId: string;
  sellerId: string;
  publishedAt: string;
}

export interface ArticlePriceChangedPayload {
  articleId: string;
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
  [EventTypes.ARTICLE_PUBLISHED]: ArticlePublishedPayload;
  [EventTypes.ARTICLE_PRICE_CHANGED]: ArticlePriceChangedPayload;
  [EventTypes.FRAUD_ALERT]: FraudAlertPayload;
}
