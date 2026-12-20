import {
  ENVELOPE_VERSION,
  type EventEnvelope,
  type EventType,
  type Money,
} from '@collector/contracts';

/**
 * Message qui ne pourra jamais être traité, quel que soit le nombre d'essais (contenu
 * invalide, article inconnu, décision incompatible) : il part directement en file de
 * lettres mortes au lieu d'être remis en file.
 */
export class UnprocessableMessageError extends Error {
  override readonly name = 'UnprocessableMessageError';
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

/** Bornes d'un integer PostgreSQL. */
const MAX_INTEGER = 2 ** 31 - 1;

/** Montant entier en centimes d'euro ; le signe n'est pas contrôlé. */
export function isMoney(value: unknown): value is Money {
  return (
    isRecord(value) &&
    value.currency === 'EUR' &&
    Number.isInteger(value.amountInCents) &&
    Math.abs(value.amountInCents as number) <= MAX_INTEGER
  );
}

/** Écarte le message : il partira en lettres mortes. */
export function invalid(message: string): never {
  throw new UnprocessableMessageError(message);
}

/** Enveloppe contrôlée ; le contenu du payload reste à valider par le service. */
export type ParsedEnvelope<TType extends EventType> = EventEnvelope<TType, Record<string, unknown>>;

/**
 * Lit un message et valide son enveloppe (@collector/contracts). Le contenu vient d'un autre
 * service : rien n'est supposé, et seuls les champs du contrat sont conservés.
 */
export function parseEnvelope<TType extends EventType>(
  content: Buffer,
  acceptedTypes: readonly TType[],
): ParsedEnvelope<TType> {
  let data: unknown;
  try {
    data = JSON.parse(content.toString('utf8'));
  } catch {
    invalid('contenu JSON invalide');
  }
  if (!isRecord(data)) {
    invalid('enveloppe attendue (objet JSON)');
  }
  const { eventId, version, occurredAt, source, correlationId, payload } = data;
  const type = acceptedTypes.find((accepted) => accepted === data.type);
  if (type === undefined) {
    invalid(`type d'événement non pris en charge : ${String(data.type)}`);
  }
  if (version !== ENVELOPE_VERSION) {
    invalid(`version d'enveloppe non prise en charge : ${String(version)}`);
  }
  if (!isText(eventId) || !isText(occurredAt) || !isText(source)) {
    invalid('eventId, occurredAt et source sont obligatoires');
  }
  if (correlationId !== undefined && typeof correlationId !== 'string') {
    invalid('correlationId doit être une chaîne');
  }
  if (!isRecord(payload)) {
    invalid('payload manquant');
  }
  return {
    eventId,
    type,
    version: ENVELOPE_VERSION,
    occurredAt,
    source,
    ...(correlationId ? { correlationId } : {}),
    payload,
  };
}
