import {
  type CollectorEvent,
  EVENTS_EXCHANGE_TYPE,
  PREDECLARED_QUEUES,
} from '@collector/contracts';
import type { ChannelModel, ConfirmChannel } from 'amqplib';
import type { AmqpConnection } from './amqp-connection';
import type { EventPublisher } from './event-publisher';
import { declareQueue } from './topology';

/** Délai maximal d'attente de la confirmation du broker. */
const CONFIRM_TIMEOUT_MS = 10_000;

/**
 * Publication sur l'exchange topic commun (collector.events), clé de routage = type de
 * l'événement (packages/contracts).
 *
 * - Exchange durable, messages persistants (survivent à un redémarrage du broker).
 * - Canal en mode confirmation (publisher confirms) : publish() ne rend la main qu'une fois
 *   le message pris en charge par le broker, et lève une erreur sinon.
 * - Files de PREDECLARED_QUEUES déclarées avant le premier envoi : un événement n'est pas perdu
 *   si son consommateur n'a encore jamais démarré.
 * - messageId = eventId : un consommateur peut écarter un doublon (livraison au moins une fois).
 */
export class RabbitMqEventPublisher implements EventPublisher {
  private channel?: { connection: ChannelModel; channel: Promise<ConfirmChannel> };

  constructor(
    private readonly connection: AmqpConnection,
    private readonly exchange: string,
  ) {}

  async publish(event: CollectorEvent): Promise<void> {
    const channel = await this.getChannel();
    channel.publish(this.exchange, event.type, Buffer.from(JSON.stringify(event)), {
      persistent: true,
      contentType: 'application/json',
      messageId: event.eventId,
      type: event.type,
      timestamp: Math.floor(Date.parse(event.occurredAt) / 1000),
      appId: event.source,
      ...(event.correlationId ? { correlationId: event.correlationId } : {}),
    });
    await withTimeout(channel.waitForConfirms(), CONFIRM_TIMEOUT_MS);
  }

  private async getChannel(): Promise<ConfirmChannel> {
    const connection = await this.connection.get();
    if (this.channel?.connection !== connection) {
      const channel = this.openChannel(connection);
      const entry = { connection, channel };
      this.channel = entry;
      channel.catch(() => this.forget(entry));
    }
    return this.channel.channel;
  }

  private async openChannel(connection: ChannelModel): Promise<ConfirmChannel> {
    const channel = await connection.createConfirmChannel();
    // Une erreur de canal le ferme : le suivant sera rouvert à la prochaine publication.
    channel.on('error', () => undefined);
    channel.on('close', () => {
      if (this.channel?.connection === connection) {
        this.channel = undefined;
      }
    });
    await channel.assertExchange(this.exchange, EVENTS_EXCHANGE_TYPE, { durable: true });
    for (const queue of PREDECLARED_QUEUES) {
      await declareQueue(channel, this.exchange, queue);
    }
    return channel;
  }

  private forget(entry: NonNullable<typeof this.channel>): void {
    if (this.channel === entry) {
      this.channel = undefined;
    }
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Pas de confirmation du broker en ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
