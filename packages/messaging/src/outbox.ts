import type { CollectorEvent } from '@collector/contracts';
import type { EntityManager } from 'typeorm';
import { OutboxEvent } from './outbox-event.entity';

/**
 * Enregistre un événement dans l'outbox. À appeler avec le gestionnaire de la transaction
 * métier : l'événement n'existe que si le changement est validé, et réciproquement.
 */
export async function enqueueEvent(manager: EntityManager, event: CollectorEvent): Promise<void> {
  await manager.insert(OutboxEvent, {
    id: event.eventId,
    type: event.type,
    envelope: event as never,
  });
}
