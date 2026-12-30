import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Matchers, MessageConsumerPact, MessageProviderPact } from '@pact-foundation/pact';

/** Contrats versionnés avec le code : un fichier par couple consommateur-producteur. */
const PACTS_DIR = resolve(__dirname, '../../pacts');

const { iso8601DateTimeWithMillis, integer, string, uuid } = Matchers;

/** Valeurs d'exemple : le contrat ne retient que leur type ou leur format. */
export const anUuid = () => uuid('0b9c4c1e-5c0e-4b8e-9d55-2f4ad5a1f001');
export const aDate = () => iso8601DateTimeWithMillis('2026-12-30T10:00:00.000Z');
/** La devise est comparée telle quelle : les consommateurs refusent toute autre valeur. */
export const euros = (amountInCents: number) => ({
  amountInCents: integer(amountInCents),
  currency: 'EUR',
});

/**
 * Enveloppe exigée par parseEnvelope (@collector/messaging). Le type et la version sont comparés
 * tels quels : le consommateur écarte toute autre valeur. correlationId est facultatif.
 */
export const envelope = (type: string, payload: Record<string, unknown>) => ({
  eventId: anUuid(),
  type,
  version: 1,
  occurredAt: aDate(),
  source: string('service-emetteur'),
  payload,
});

/** Contrat entre un consommateur et un producteur, écrit dans pacts/ (spécification V3). */
export function eventPact(consumer: string, provider: string): MessageConsumerPact {
  mkdirSync(PACTS_DIR, { recursive: true });
  return new MessageConsumerPact({
    consumer,
    provider,
    dir: PACTS_DIR,
    spec: 3,
    pactfileWriteMode: 'update',
    logLevel: 'error',
  });
}

/** Message décrit par le contrat, tel que le consommateur le reçoit de RabbitMQ. */
export const toBuffer = (contents: unknown) => Buffer.from(JSON.stringify(contents));

/**
 * Rejoue tous les contrats d'un producteur : chaque description de message est associée à une
 * fonction qui produit l'enveloppe avec le vrai code du service.
 */
export function verifyEvents(
  provider: string,
  messageProviders: Record<string, () => Promise<unknown>>,
): Promise<unknown> {
  const pactUrls = readdirSync(PACTS_DIR)
    .filter((file) => file.endsWith('.json'))
    .map((file) => join(PACTS_DIR, file))
    .filter((file) => JSON.parse(readFileSync(file, 'utf8')).provider.name === provider);
  if (pactUrls.length === 0) {
    throw new Error(`Aucun contrat pour ${provider} dans ${PACTS_DIR}`);
  }
  return new MessageProviderPact({
    provider,
    messageProviders,
    pactUrls,
    logLevel: 'error',
  }).verify();
}
