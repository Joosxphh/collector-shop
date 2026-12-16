import { ENVELOPE_VERSION, type EventEnvelope } from './envelope';
import type { EventType } from './event-types';
import type { EventPayloadMap } from './payloads';

/** Message typé pour un type d'événement donné. */
export type CollectorEvent<TType extends EventType = EventType> = {
  [K in TType]: EventEnvelope<K, EventPayloadMap[K]>;
}[TType];

export interface CreateEventOptions {
  correlationId?: string;
  eventId?: string;
  occurredAt?: Date;
}

/** Construit une enveloppe complète à partir d'un type, d'une source et d'un payload. */
export function createEvent<TType extends EventType>(
  type: TType,
  source: string,
  payload: EventPayloadMap[TType],
  options: CreateEventOptions = {},
): EventEnvelope<TType, EventPayloadMap[TType]> {
  return {
    eventId: options.eventId ?? globalThis.crypto.randomUUID(),
    type,
    version: ENVELOPE_VERSION,
    occurredAt: (options.occurredAt ?? new Date()).toISOString(),
    source,
    ...(options.correlationId ? { correlationId: options.correlationId } : {}),
    payload,
  };
}
