import { EVENTS_EXCHANGE, EVENTS_EXCHANGE_TYPE, type CollectorEvent } from '@collector/contracts';
import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { type ChannelModel, type ConfirmChannel, connect } from 'amqplib';
import type { EventPublisher } from './event-publisher';

/**
 * Publication sur l'exchange topic commun (collector.events), clé de routage = type de
 * l'événement (packages/contracts).
 *
 * - Connexion ouverte au premier envoi, puis réutilisée ; recréée si elle est perdue.
 * - Canal en mode confirmation : publish() ne rend la main qu'une fois le message accepté
 *   par le broker (ou lève une erreur).
 * - Messages persistants, JSON, identifiés par eventId (idempotence côté consommateur).
 *
 * Variables : RABBITMQ_URL (obligatoire pour publier), RABBITMQ_EXCHANGE (collector.events
 * par défaut).
 */
@Injectable()
export class RabbitMqEventPublisher implements EventPublisher, OnModuleDestroy {
  private readonly logger = new Logger(RabbitMqEventPublisher.name);
  private connection?: ChannelModel;
  private channel?: Promise<ConfirmChannel>;

  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {}

  private get exchange(): string {
    return this.env.RABBITMQ_EXCHANGE ?? EVENTS_EXCHANGE;
  }

  async publish(event: CollectorEvent): Promise<void> {
    const channel = await this.getChannel();
    channel.publish(this.exchange, event.type, Buffer.from(JSON.stringify(event)), {
      persistent: true,
      contentType: 'application/json',
      messageId: event.eventId,
      type: event.type,
      timestamp: Date.parse(event.occurredAt),
      appId: event.source,
    });
    await channel.waitForConfirms();
  }

  async onModuleDestroy(): Promise<void> {
    await this.connection?.close().catch(() => undefined);
  }

  private getChannel(): Promise<ConfirmChannel> {
    this.channel ??= this.openChannel().catch((error: unknown) => {
      this.channel = undefined;
      throw error;
    });
    return this.channel;
  }

  private async openChannel(): Promise<ConfirmChannel> {
    const url = this.env.RABBITMQ_URL;
    if (!url) {
      throw new Error('Variable RABBITMQ_URL manquante : impossible de publier un événement');
    }
    const connection = await connect(url);
    const reset = () => {
      this.connection = undefined;
      this.channel = undefined;
    };
    connection.on('close', reset);
    connection.on('error', (error: Error) => {
      this.logger.error(`Connexion RabbitMQ en erreur : ${error.message}`);
    });
    this.connection = connection;

    const channel = await connection.createConfirmChannel();
    await channel.assertExchange(this.exchange, EVENTS_EXCHANGE_TYPE, { durable: true });
    return channel;
  }
}
