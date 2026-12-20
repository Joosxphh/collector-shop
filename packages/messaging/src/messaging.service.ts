import { Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { AmqpConnection } from './amqp-connection';
import type { EventPublisher } from './event-publisher';
import { type MessagingConfig, readMessagingConfig } from './messaging.config';
import { RabbitMqEventPublisher } from './rabbitmq-event-publisher';

/**
 * Accès à RabbitMQ pour le service : connexion partagée et publication confirmée.
 * Sans RABBITMQ_URL, la messagerie est désactivée : les événements s'accumulent dans
 * l'outbox et partiront dès qu'un broker sera configuré.
 */
@Injectable()
export class MessagingService implements OnApplicationShutdown {
  readonly config: MessagingConfig;
  readonly connection?: AmqpConnection;
  readonly publisher?: EventPublisher;

  constructor() {
    this.config = readMessagingConfig();
    if (this.config.url) {
      this.connection = new AmqpConnection(this.config.url, this.config.reconnectDelayMs);
      this.publisher = new RabbitMqEventPublisher(this.connection, this.config.exchange);
    } else {
      new Logger(MessagingService.name).warn(
        'RABBITMQ_URL absente : messagerie désactivée (événements conservés dans l’outbox)',
      );
    }
  }

  /** Après l'arrêt du relais et des consommateurs (onModuleDestroy). */
  async onApplicationShutdown(): Promise<void> {
    await this.connection?.close();
  }
}
