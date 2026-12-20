import { EventTypes, type EventType } from './event-types';

/** File d'un service consommateur. */
export interface ConsumerQueue {
  /** Nom de la file quorum durable ; ses lettres mortes vont dans <nom>.dlq. */
  name: string;
  /** Types d'événements (clés de routage) que la file reçoit. */
  bindings: readonly EventType[];
}

/** Articles à contrôler par moderation-service. */
export const MODERATION_ARTICLES_QUEUE: ConsumerQueue = {
  name: 'moderation.articles',
  bindings: [EventTypes.ARTICLE_SUBMITTED],
};

/** Changements de prix à analyser par moderation-service (US-09). */
export const MODERATION_PRICE_CHANGES_QUEUE: ConsumerQueue = {
  name: 'moderation.price-changes',
  bindings: [EventTypes.ARTICLE_PRICE_CHANGED],
};

/** Articles publiés à annoncer par notification-service (US-11). */
export const NOTIFICATION_PUBLISHED_ARTICLES_QUEUE: ConsumerQueue = {
  name: 'notification.published-articles',
  bindings: [EventTypes.ARTICLE_PUBLISHED],
};

/** Changements de prix à annoncer par notification-service (US-12). */
export const NOTIFICATION_PRICE_CHANGES_QUEUE: ConsumerQueue = {
  name: 'notification.price-changes',
  bindings: [EventTypes.ARTICLE_PRICE_CHANGED],
};

/**
 * Files déclarées aussi par les services qui publient, avant leur premier envoi : leurs
 * événements sont conservés même si le consommateur n'a encore jamais démarré.
 */
export const PREDECLARED_QUEUES: readonly ConsumerQueue[] = [
  MODERATION_ARTICLES_QUEUE,
  MODERATION_PRICE_CHANGES_QUEUE,
  NOTIFICATION_PUBLISHED_ARTICLES_QUEUE,
  NOTIFICATION_PRICE_CHANGES_QUEUE,
];
