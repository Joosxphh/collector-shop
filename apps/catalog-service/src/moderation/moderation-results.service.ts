import { createEvent, EventTypes } from '@collector/contracts';
import { enqueueEvent, OutboxRelay, UnprocessableMessageError } from '@collector/messaging';
import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Article } from '../articles/article.entity';
import { SERVICE_NAME } from '../service.constants';
import {
  decideTransition,
  type ModerationResult,
  targetStatus,
  type TransitionDecision,
} from './moderation-result';

export type ModerationOutcome = Exclude<TransitionDecision, 'conflict'>;

/**
 * Applique un résultat de modération (COL-15) : l'article passe en PUBLIE ou REJETE, ou
 * EN_REVUE s'il doit être examiné par un modérateur.
 *
 * - L'article est verrouillé (SELECT ... FOR UPDATE) : deux livraisons simultanées du même
 *   message sont traitées l'une après l'autre, la seconde est reconnue comme doublon.
 * - Une approbation enregistre article.published dans l'outbox, dans la même transaction
 *   que le changement de statut (ADR 0012) : l'événement part une fois l'article publié,
 *   même si RabbitMQ est indisponible à cet instant.
 * - Un doublon ne change rien et ne produit aucun événement.
 */
@Injectable()
export class ModerationResultsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly outbox: OutboxRelay,
  ) {}

  async apply(event: ModerationResult): Promise<ModerationOutcome> {
    const { articleId } = event.payload;

    const outcome = await this.dataSource.transaction(async (manager) => {
      const article = await manager.findOne(Article, {
        where: { id: articleId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!article) {
        throw new UnprocessableMessageError(`article ${articleId} introuvable`);
      }
      const decision = decideTransition(article.status, event.type);
      if (decision === 'already-applied') {
        return decision;
      }
      if (decision === 'conflict') {
        throw new UnprocessableMessageError(
          `article ${articleId} déjà au statut ${article.status} : ${event.type} ignoré`,
        );
      }

      const now = new Date();
      article.status = targetStatus(event.type);
      // Une mise en revue n'est pas une décision : ni date ni modérateur.
      if (event.type !== EventTypes.ARTICLE_REVIEW_REQUIRED) {
        article.moderatedAt = now;
        article.moderatorId = event.payload.moderatorId;
      }
      if (event.type === EventTypes.ARTICLE_APPROVED) {
        article.publishedAt = now;
      } else if (event.type === EventTypes.ARTICLE_REJECTED) {
        article.rejectionReasons = event.payload.reasons;
      }
      await manager.save(article);

      if (event.type === EventTypes.ARTICLE_APPROVED) {
        await enqueueEvent(
          manager,
          createEvent(
            EventTypes.ARTICLE_PUBLISHED,
            SERVICE_NAME,
            {
              articleId,
              sellerId: article.sellerId,
              title: article.title,
              categoryId: article.categoryId,
              price: { amountInCents: article.priceCents, currency: 'EUR' },
              publishedAt: now.toISOString(),
            },
            // La chaîne soumission -> modération -> publication reste traçable.
            { correlationId: event.correlationId ?? event.eventId },
          ),
        );
      }
      return decision;
    });

    if (outcome === 'apply' && event.type === EventTypes.ARTICLE_APPROVED) {
      this.outbox.notify();
    }
    return outcome;
  }
}
