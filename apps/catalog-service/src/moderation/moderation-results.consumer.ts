import { EVENTS_EXCHANGE_TYPE, EventTypes } from '@collector/contracts';
import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import type { Channel, ChannelModel, ConsumeMessage } from 'amqplib';
import { MessagingService } from '../messaging/messaging.service';
import { parseModerationResult, UnprocessableMessageError } from './moderation-result';
import { ModerationResultsService } from './moderation-results.service';

/** File durable du catalogue pour les décisions de modération. */
export const MODERATION_RESULTS_QUEUE = 'catalog.moderation-results';
/** File de lettres mortes : messages écartés, à examiner (console RabbitMQ). */
export const MODERATION_RESULTS_DLQ = `${MODERATION_RESULTS_QUEUE}.dlq`;
export const MODERATION_RESULTS_BINDINGS = [
  EventTypes.ARTICLE_APPROVED,
  EventTypes.ARTICLE_REJECTED,
] as const;
/**
 * Nombre d'essais d'un message en échec passager avant de l'envoyer en lettres mortes.
 *
 * Compté par le consommateur : depuis RabbitMQ 4, un nack avec remise en file n'incrémente
 * que x-acquired-count, pas x-delivery-count, et ne déclenche donc pas x-delivery-limit.
 */
export const MODERATION_RESULTS_MAX_ATTEMPTS = 5;
/**
 * Filet de sécurité du broker : livraisons en échec (consommateur arrêté ou canal fermé
 * sans ack) au-delà desquelles le message part en lettres mortes, pour qu'un message qui
 * ferait tomber le service à chaque livraison ne boucle pas indéfiniment. Argument de la
 * file : le modifier impose de recréer la file (ou de passer par une policy RabbitMQ).
 */
export const MODERATION_RESULTS_DELIVERY_LIMIT = 5;

/**
 * Consommateur de article.approved et article.rejected (COL-15).
 *
 * Topologie, déclarée à chaque (re)connexion :
 * - file quorum durable catalog.moderation-results, liée aux deux clés sur collector.events ;
 * - lettres mortes vers catalog.moderation-results.dlq (exchange par défaut).
 *
 * Acquittement manuel, après validation de la transaction :
 * - succès ou doublon : ack ;
 * - message impossible à traiter (UnprocessableMessageError) : nack sans remise en file,
 *   le message part aussitôt en file de lettres mortes ;
 * - échec passager (base indisponible...) : nack avec remise en file après un délai ; au
 *   MODERATION_RESULTS_MAX_ATTEMPTS-ième essai, nack sans remise en file (lettres mortes).
 * Un arrêt du service avant l'ack provoque une nouvelle livraison, reconnue comme doublon.
 */
@Injectable()
export class ModerationResultsConsumer implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(ModerationResultsConsumer.name);
  private readonly inFlight = new Set<Promise<void>>();
  private active?: { channel: Channel; consumerTag: string };
  private restartTimer?: NodeJS.Timeout;
  private stopping = false;

  constructor(
    private readonly messaging: MessagingService,
    private readonly results: ModerationResultsService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    // Rejouée par la connexion partagée à chaque reconnexion au broker.
    await this.messaging.connection?.onConnect((connection) => this.start(connection));
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    clearTimeout(this.restartTimer);
    const active = this.active;
    this.active = undefined;
    if (active) {
      // Plus de nouvelles livraisons, puis fin des traitements en cours (ack compris).
      await active.channel.cancel(active.consumerTag).catch(() => undefined);
    }
    await Promise.allSettled(this.inFlight);
    await active?.channel.close().catch(() => undefined);
  }

  /** Traite une livraison et l'acquitte ; exposé pour les tests unitaires. */
  async handle(channel: Channel, message: ConsumeMessage): Promise<void> {
    const ref = message.properties.messageId ?? `livraison ${message.fields.deliveryTag}`;
    try {
      const event = parseModerationResult(message.content);
      const outcome = await this.results.apply(event);
      if (outcome === 'already-applied') {
        this.logger.log(`${event.type} ${event.eventId} déjà appliqué : ignoré`);
      }
      settle(() => channel.ack(message));
    } catch (error) {
      if (error instanceof UnprocessableMessageError) {
        this.logger.error(
          `Message ${ref} écarté vers ${MODERATION_RESULTS_DLQ} : ${error.message}`,
        );
        settle(() => channel.nack(message, false, false));
        return;
      }
      const attempt = attemptNumber(message);
      if (attempt >= MODERATION_RESULTS_MAX_ATTEMPTS) {
        this.logger.error(
          `Message ${ref} écarté vers ${MODERATION_RESULTS_DLQ} après ${attempt} essais : ${String(error)}`,
        );
        settle(() => channel.nack(message, false, false));
        return;
      }
      const { consumerRetryDelayMs } = this.messaging.config;
      this.logger.warn(
        `Traitement du message ${ref} en échec (essai ${attempt}/${MODERATION_RESULTS_MAX_ATTEMPTS}, ${String(error)}) : remis en file dans ${consumerRetryDelayMs} ms`,
      );
      await sleep(consumerRetryDelayMs);
      settle(() => channel.nack(message, false, true));
    }
  }

  private async start(connection: ChannelModel): Promise<void> {
    const { exchange, consumerPrefetch } = this.messaging.config;
    const channel = await connection.createChannel();
    channel.on('error', (error: Error) => {
      this.logger.error(`Canal du consommateur en erreur : ${error.message}`);
    });
    channel.on('close', () => {
      if (this.active?.channel === channel) {
        this.active = undefined;
        this.scheduleRestart();
      }
    });
    try {
      await channel.assertExchange(exchange, EVENTS_EXCHANGE_TYPE, { durable: true });
      await channel.assertQueue(MODERATION_RESULTS_DLQ, {
        durable: true,
        arguments: { 'x-queue-type': 'quorum' },
      });
      await channel.assertQueue(MODERATION_RESULTS_QUEUE, {
        durable: true,
        arguments: {
          'x-queue-type': 'quorum',
          'x-dead-letter-exchange': '',
          'x-dead-letter-routing-key': MODERATION_RESULTS_DLQ,
          'x-delivery-limit': MODERATION_RESULTS_DELIVERY_LIMIT,
        },
      });
      for (const routingKey of MODERATION_RESULTS_BINDINGS) {
        await channel.bindQueue(MODERATION_RESULTS_QUEUE, exchange, routingKey);
      }
      await channel.prefetch(consumerPrefetch);
      const { consumerTag } = await channel.consume(
        MODERATION_RESULTS_QUEUE,
        (message) => message && this.track(this.handle(channel, message)),
        { noAck: false },
      );
      this.active = { channel, consumerTag };
    } catch (error) {
      await channel.close().catch(() => undefined);
      throw error;
    }
    this.logger.log(`Consommation de ${MODERATION_RESULTS_QUEUE} démarrée`);
  }

  /**
   * Canal fermé alors que la connexion reste ouverte (erreur de canal) : nouveau canal après
   * un délai. Si c'est la connexion qui est perdue, sa reconnexion rejoue start().
   */
  private scheduleRestart(): void {
    if (this.stopping || this.restartTimer) {
      return;
    }
    this.restartTimer = setTimeout(() => {
      this.restartTimer = undefined;
      void this.restart();
    }, this.messaging.config.reconnectDelayMs);
  }

  private async restart(): Promise<void> {
    if (this.stopping || this.active || !this.messaging.connection) {
      return;
    }
    try {
      const connection = await this.messaging.connection.get();
      if (!this.stopping && !this.active) {
        await this.start(connection);
      }
    } catch (error) {
      // Broker injoignable : la reconnexion de la connexion partagée rejouera start().
      this.logger.warn(`Reprise de la consommation impossible pour l'instant : ${String(error)}`);
    }
  }

  private track(work: Promise<void>): void {
    this.inFlight.add(work);
    void work.finally(() => this.inFlight.delete(work));
  }
}

/**
 * Rang de la livraison courante (1 pour la première), d'après les compteurs que les files
 * quorum ajoutent aux messages déjà livrés : x-acquired-count (remis en file par nack) et
 * x-delivery-count (livraison en échec).
 */
export function attemptNumber(message: ConsumeMessage): number {
  const headers = message.properties.headers ?? {};
  const count = (name: string) => {
    const value = Number(headers[name] ?? 0);
    return Number.isFinite(value) && value > 0 ? value : 0;
  };
  return count('x-acquired-count') + count('x-delivery-count') + 1;
}

/** ack/nack sur un canal fermé : sans effet, le broker relivrera le message. */
function settle(acknowledge: () => void): void {
  try {
    acknowledge();
  } catch {
    // Canal fermé entre-temps.
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
