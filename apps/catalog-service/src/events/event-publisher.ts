import type { CollectorEvent } from '@collector/contracts';

/** Jeton d'injection du publicateur d'événements. */
export const EVENT_PUBLISHER = Symbol('EVENT_PUBLISHER');

/** Publication d'un événement métier sur le bus (RabbitMQ en production). */
export interface EventPublisher {
  publish(event: CollectorEvent): Promise<void>;
}
