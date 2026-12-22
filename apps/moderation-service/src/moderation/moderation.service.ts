import {
  type ArticleSubmittedPayload,
  type CollectorEvent,
  createEvent,
  EventTypes,
} from '@collector/contracts';
import { enqueueEvent, OutboxRelay } from '@collector/messaging';
import { Injectable } from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import { SERVICE_NAME } from '../service.constants';
import type { ArticleSubmitted } from './article-submitted';
import { FraudAlert } from './fraud-alert.entity';
import { ModerationDecision } from './moderation-decision.entity';
import { readModerationConfig } from './moderation.config';
import { moderate, ModerationOutcome, type Verdict } from './moderation-rules';
import { ObservedPrice } from './observed-price.entity';

/** moderatorId des décisions prises sans intervention humaine. */
export const AUTOMATIC_MODERATOR = 'moderation-automatique';

/**
 * Contrôle automatique des articles soumis (US-07).
 *
 * Décision, alerte, prix observé et événements à publier (outbox, ADR 0012) sont enregistrés
 * dans une même transaction. La décision a pour clé l'eventId de la soumission : un message en
 * double, même traité en parallèle, n'insère rien et ne produit aucun événement.
 */
@Injectable()
export class ModerationService {
  private readonly config = readModerationConfig();

  constructor(
    private readonly dataSource: DataSource,
    private readonly outbox: OutboxRelay,
  ) {}

  async review(event: ArticleSubmitted): Promise<ModerationOutcome | 'already-processed'> {
    const article = event.payload;

    const outcome = await this.dataSource.transaction(async (manager) => {
      const medianCents = await categoryMedian(manager, article, this.config.minApprovedArticles);
      const verdict = moderate(article, medianCents);

      const inserted = await manager
        .createQueryBuilder()
        .insert()
        .into(ModerationDecision)
        .values({
          eventId: event.eventId,
          articleId: article.articleId,
          sellerId: article.sellerId,
          categoryId: article.categoryId,
          outcome: verdict.outcome,
          reasons: verdict.reasons,
          priceCents: article.price.amountInCents,
          medianCents,
        })
        .orIgnore()
        .returning('event_id')
        .execute();
      if ((inserted.raw as unknown[]).length === 0) {
        return 'already-processed' as const;
      }

      if (verdict.outcome === ModerationOutcome.APPROUVE) {
        await manager.upsert(
          ObservedPrice,
          {
            articleId: article.articleId,
            categoryId: article.categoryId,
            priceCents: article.price.amountInCents,
          },
          ['articleId'],
        );
      }
      // La chaîne soumission -> modération -> publication reste traçable.
      const correlationId = event.correlationId ?? event.eventId;
      for (const result of resultEvents(article, verdict, correlationId)) {
        if (result.type === EventTypes.FRAUD_ALERT) {
          await manager.insert(FraudAlert, {
            id: result.eventId,
            decisionEventId: event.eventId,
            articleId: article.articleId,
            sellerId: article.sellerId,
            reason: result.payload.reason as FraudAlert['reason'],
            severity: result.payload.severity,
          });
        }
        await enqueueEvent(manager, result);
      }
      return verdict.outcome;
    });

    if (outcome !== 'already-processed') {
      this.outbox.notify();
    }
    return outcome;
  }
}

/**
 * Prix médian des articles approuvés de la catégorie, hors l'article contrôlé ; null s'ils
 * sont moins de minArticles, la médiane n'étant alors pas représentative.
 */
async function categoryMedian(
  manager: EntityManager,
  { articleId, categoryId }: ArticleSubmittedPayload,
  minArticles: number,
): Promise<number | null> {
  const row = await manager
    .createQueryBuilder(ObservedPrice, 'observed')
    .select('percentile_cont(0.5) WITHIN GROUP (ORDER BY observed.priceCents)', 'median')
    .addSelect('COUNT(*)::int', 'count')
    .where('observed.categoryId = :categoryId', { categoryId })
    .andWhere('observed.articleId <> :articleId', { articleId })
    .getRawOne<{ median: number | null; count: number }>();
  return row && row.count >= minArticles ? row.median : null;
}

/** Événements annonçant le résultat du contrôle. */
function resultEvents(
  { articleId, sellerId }: ArticleSubmittedPayload,
  verdict: Verdict,
  correlationId: string,
): CollectorEvent[] {
  const options = { correlationId };
  const moderatorId = AUTOMATIC_MODERATOR;
  switch (verdict.outcome) {
    case ModerationOutcome.APPROUVE:
      return [
        createEvent(EventTypes.ARTICLE_APPROVED, SERVICE_NAME, { articleId, moderatorId }, options),
      ];
    case ModerationOutcome.REJETE:
      return [
        createEvent(
          EventTypes.ARTICLE_REJECTED,
          SERVICE_NAME,
          { articleId, moderatorId, reasons: verdict.reasons },
          options,
        ),
      ];
    case ModerationOutcome.EN_REVUE:
      return [
        createEvent(
          EventTypes.ARTICLE_REVIEW_REQUIRED,
          SERVICE_NAME,
          { articleId, reasons: verdict.reasons },
          options,
        ),
        ...verdict.reasons.map((reason) =>
          createEvent(
            EventTypes.FRAUD_ALERT,
            SERVICE_NAME,
            { articleId, sellerId, severity: 'medium', reason },
            options,
          ),
        ),
      ];
  }
}
