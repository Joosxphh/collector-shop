import type { EventType } from './event-types';

/** Version courante du format d'enveloppe. */
export const ENVELOPE_VERSION = 1;

/** Enveloppe commune à tous les messages publiés sur l'exchange. */
export interface EventEnvelope<TType extends EventType = EventType, TPayload = unknown> {
  /** Identifiant unique du message (UUID v4), utile pour l'idempotence côté consommateur. */
  eventId: string;
  /** Type d'événement, identique à la clé de routage. */
  type: TType;
  /** Version du format d'enveloppe. */
  version: typeof ENVELOPE_VERSION;
  /** Date d'occurrence au format ISO 8601. */
  occurredAt: string;
  /** Service émetteur, par exemple "catalog-service". */
  source: string;
  /** Identifiant de corrélation propagé d'un service à l'autre. */
  correlationId?: string;
  /** Données propres à l'événement. */
  payload: TPayload;
}
