import type { CollectorEvent } from '@collector/contracts';

/** Publication d'un événement métier sur le bus (RabbitMQ), confirmée par le broker. */
export interface EventPublisher {
  publish(event: CollectorEvent): Promise<void>;
}
