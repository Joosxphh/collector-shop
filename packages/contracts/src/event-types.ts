/**
 * Types d'événements métier. Chaque valeur sert aussi de clé de routage
 * sur l'exchange topic, ce qui permet des abonnements du type "article.*".
 */
export const EventTypes = {
  ARTICLE_SUBMITTED: 'article.submitted',
  ARTICLE_APPROVED: 'article.approved',
  ARTICLE_REJECTED: 'article.rejected',
  ARTICLE_REVIEW_REQUIRED: 'article.review_required',
  ARTICLE_PUBLISHED: 'article.published',
  ARTICLE_PRICE_CHANGED: 'article.price_changed',
  FRAUD_ALERT: 'fraud.alert',
} as const;

export type EventType = (typeof EventTypes)[keyof typeof EventTypes];

export const ALL_EVENT_TYPES: readonly EventType[] = Object.values(EventTypes);
