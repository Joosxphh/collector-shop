import { type ConsumerQueue, EVENTS_EXCHANGE_TYPE } from '@collector/contracts';
import type { Channel } from 'amqplib';

/** File de lettres mortes : messages écartés, à examiner (console RabbitMQ). */
export function deadLetterQueue(queue: string): string {
  return `${queue}.dlq`;
}

/**
 * Filet de sécurité du broker : livraisons en échec (consommateur arrêté ou canal fermé
 * sans ack) au-delà desquelles le message part en lettres mortes, pour qu'un message qui
 * ferait tomber le service à chaque livraison ne boucle pas indéfiniment. Argument de la
 * file : le modifier impose de recréer la file (ou de passer par une policy RabbitMQ).
 */
export const CONSUMER_DELIVERY_LIMIT = 5;

/**
 * Déclare l'exchange, une file, ses lettres mortes et ses liaisons. Idempotent : le
 * consommateur et les services qui publient passent tous par ici, donc avec les mêmes
 * arguments (RabbitMQ refuse de redéclarer une file avec des arguments différents).
 */
export async function declareQueue(
  channel: Channel,
  exchange: string,
  { name, bindings }: ConsumerQueue,
): Promise<void> {
  const deadLetters = deadLetterQueue(name);
  await channel.assertExchange(exchange, EVENTS_EXCHANGE_TYPE, { durable: true });
  await channel.assertQueue(deadLetters, {
    durable: true,
    arguments: { 'x-queue-type': 'quorum' },
  });
  await channel.assertQueue(name, {
    durable: true,
    arguments: {
      'x-queue-type': 'quorum',
      'x-dead-letter-exchange': '',
      'x-dead-letter-routing-key': deadLetters,
      'x-delivery-limit': CONSUMER_DELIVERY_LIMIT,
    },
  });
  for (const routingKey of bindings) {
    await channel.bindQueue(name, exchange, routingKey);
  }
}
