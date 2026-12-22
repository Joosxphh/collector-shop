import { createEvent, EventTypes, FraudReasons } from '@collector/contracts';
import { type ArticlePriceChanged, enqueueEvent, OutboxRelay } from '@collector/messaging';
import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { SERVICE_NAME } from '../service.constants';
import { FraudAlert } from './fraud-alert.entity';
import { isSuspiciousVariation } from './moderation-rules';
import { readModerationConfig } from './moderation.config';
import { PriceChange } from './price-change.entity';

export type PriceChangeOutcome = 'normal' | 'suspicious' | 'already-processed';

/**
 * Analyse de fraude des changements de prix (US-09) : une variation supérieure au seuil est
 * enregistrée comme alerte et annoncée par fraud.alert, dans une même transaction (outbox).
 * L'article reste publié : l'alerte demande un examen, elle ne décide rien.
 */
@Injectable()
export class PriceChangesService {
  private readonly config = readModerationConfig();

  constructor(
    private readonly dataSource: DataSource,
    private readonly outbox: OutboxRelay,
  ) {}

  async analyse(event: ArticlePriceChanged): Promise<PriceChangeOutcome> {
    const { articleId, sellerId, previousPrice, newPrice } = event.payload;
    const suspicious = isSuspiciousVariation(
      previousPrice.amountInCents,
      newPrice.amountInCents,
      this.config.maxPriceVariationPercent,
    );

    const outcome = await this.dataSource.transaction(async (manager) => {
      const inserted = await manager
        .createQueryBuilder()
        .insert()
        .into(PriceChange)
        .values({
          eventId: event.eventId,
          articleId,
          sellerId,
          previousPriceCents: previousPrice.amountInCents,
          newPriceCents: newPrice.amountInCents,
          suspicious,
          changedAt: new Date(event.occurredAt),
        })
        .orIgnore()
        .returning('event_id')
        .execute();
      if ((inserted.raw as unknown[]).length === 0) {
        return 'already-processed';
      }
      if (!suspicious) {
        return 'normal';
      }
      const reason = FraudReasons.VARIATION_PRIX_ANORMALE;
      const severity = 'medium';
      const alert = createEvent(
        EventTypes.FRAUD_ALERT,
        SERVICE_NAME,
        { articleId, sellerId, severity, reason },
        { correlationId: event.correlationId ?? event.eventId },
      );
      await manager.insert(FraudAlert, {
        id: alert.eventId,
        priceChangeEventId: event.eventId,
        articleId,
        sellerId,
        reason,
        severity,
      });
      await enqueueEvent(manager, alert);
      return 'suspicious';
    });

    if (outcome === 'suspicious') {
      this.outbox.notify();
    }
    return outcome;
  }
}
