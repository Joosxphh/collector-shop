import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { EventPublisher } from '../messaging/event-publisher';
import { MessagingService } from '../messaging/messaging.service';
import { OutboxEvent } from './outbox-event.entity';

export interface RelayResult {
  published: number;
  /** Une publication a échoué : le lot s'est arrêté sur cet événement. */
  failed: boolean;
}

/**
 * Relais de l'outbox (ADR 0012) : publie les événements en attente, dans l'ordre
 * d'enregistrement, puis les marque comme envoyés.
 *
 * - Lot verrouillé (FOR UPDATE SKIP LOCKED) : plusieurs réplicas du service peuvent tourner
 *   sans publier deux fois le même événement en parallèle.
 * - Un événement n'est marqué envoyé qu'après la confirmation du broker. Si le service
 *   s'arrête entre les deux, il sera republié : livraison au moins une fois, les
 *   consommateurs dédupliquent sur eventId.
 * - En cas d'échec (broker indisponible), le lot s'arrête et le relais réessaie après
 *   outboxRetryDelayMs ; l'événement reste en base, rien n'est perdu.
 */
@Injectable()
export class OutboxRelay implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(OutboxRelay.name);
  private running?: Promise<void>;
  private stopped = false;
  private notified = false;
  private wake?: () => void;
  private failing = false;

  constructor(
    private readonly dataSource: DataSource,
    private readonly messaging: MessagingService,
  ) {}

  onApplicationBootstrap(): void {
    if (this.messaging.publisher) {
      this.running = this.loop(this.messaging.publisher);
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    this.wake?.();
    await this.running;
  }

  /** Signale un nouvel événement validé : le relais passe sans attendre la scrutation. */
  notify(): void {
    this.notified = true;
    if (!this.failing) {
      this.wake?.();
    }
  }

  /** Publie un lot d'événements en attente (une transaction). */
  relayPending(publisher: EventPublisher): Promise<RelayResult> {
    const { outboxBatchSize } = this.messaging.config;
    return this.dataSource.transaction(async (manager) => {
      const events = await manager
        .createQueryBuilder(OutboxEvent, 'event')
        .where('event.publishedAt IS NULL')
        .orderBy('event.createdAt', 'ASC')
        .addOrderBy('event.id', 'ASC')
        .limit(outboxBatchSize)
        .setLock('pessimistic_write')
        .setOnLocked('skip_locked')
        .getMany();

      let published = 0;
      for (const event of events) {
        try {
          await publisher.publish(event.envelope);
        } catch (error) {
          await manager.update(OutboxEvent, event.id, {
            attempts: event.attempts + 1,
            lastError: String(error).slice(0, 1_000),
          });
          this.reportFailure(event, error);
          return { published, failed: true };
        }
        await manager.update(OutboxEvent, event.id, {
          publishedAt: new Date(),
          attempts: event.attempts + 1,
          lastError: null,
        });
        published += 1;
      }
      return { published, failed: false };
    });
  }

  private async loop(publisher: EventPublisher): Promise<void> {
    const { outboxPollIntervalMs, outboxRetryDelayMs, outboxBatchSize } = this.messaging.config;
    while (!this.stopped) {
      this.notified = false;
      let delay = outboxPollIntervalMs;
      try {
        const result = await this.relayPending(publisher);
        if (result.failed) {
          delay = outboxRetryDelayMs;
        } else {
          this.recovered(result.published);
          if (result.published === outboxBatchSize) {
            delay = 0; // il en reste probablement : lot suivant tout de suite
          }
        }
      } catch (error) {
        // Base indisponible, par exemple : même traitement qu'un échec de publication.
        this.logger.error(`Relais de l'outbox en échec : ${String(error)}`);
        this.failing = true;
        delay = outboxRetryDelayMs;
      }
      await this.sleep(delay);
    }
  }

  private sleep(ms: number): Promise<void> {
    if (this.stopped || ms === 0 || (this.notified && !this.failing)) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      const timer = setTimeout(done, ms);
      function done() {
        clearTimeout(timer);
        resolve();
      }
      this.wake = done;
    }).finally(() => {
      this.wake = undefined;
    });
  }

  /** Un seul avertissement par période d'indisponibilité, pas un par tentative. */
  private reportFailure(event: OutboxEvent, error: unknown): void {
    if (!this.failing) {
      this.logger.warn(
        `Publication de ${event.type} (${event.id}) impossible, nouvel essai planifié : ${String(error)}`,
      );
    }
    this.failing = true;
  }

  private recovered(published: number): void {
    if (this.failing) {
      this.logger.log(`Publication rétablie (${published} événement(s) envoyé(s))`);
      this.failing = false;
    }
  }
}
