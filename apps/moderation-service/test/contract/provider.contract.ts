import {
  type ArticlePriceChangedPayload,
  type ArticleSubmittedPayload,
  type CollectorEvent,
  createEvent,
  EventTypes,
} from '@collector/contracts';
import { OutboxEvent, type OutboxRelay } from '@collector/messaging';
import type { DataSource, EntityManager } from 'typeorm';
import { verifyEvents } from '../../../../tests/contract/pact';
import { ModerationService } from '../../src/moderation/moderation.service';
import { PriceChangesService } from '../../src/moderation/price-changes.service';
import { SERVICE_NAME } from '../../src/service.constants';

const article: ArticleSubmittedPayload = {
  articleId: '5f0c1c52-7a53-4b0c-8a36-0d2f5c1b7e01',
  sellerId: 'vendeur-1',
  categoryId: '5f0c1c52-7a53-4b0c-8a36-0d2f5c1b7e02',
  title: 'Poster dédicacé',
  description: 'Affiche originale de 1984, signée au feutre noir, conservée à plat sous verre.',
  photoUrls: ['https://images.collector.test/1.jpg'],
  price: { amountInCents: 10_000, currency: 'EUR' },
};

const priceChange: ArticlePriceChangedPayload = {
  articleId: article.articleId,
  sellerId: article.sellerId,
  title: article.title,
  previousPrice: { amountInCents: 10_000, currency: 'EUR' },
  newPrice: { amountInCents: 1_000, currency: 'EUR' },
};

/**
 * Exécute le vrai service sur une base simulée et renvoie l'enveloppe du type demandé, telle
 * qu'elle est insérée dans l'outbox (le relais la publie ensuite sans la modifier).
 */
async function outboxed(
  type: string,
  medianCents: number | null,
  run: (dataSource: DataSource, relay: OutboxRelay) => Promise<unknown>,
): Promise<CollectorEvent> {
  const envelopes: CollectorEvent[] = [];
  const query: Record<string, unknown> = {
    getRawOne: async () => ({ median: medianCents, count: medianCents === null ? 0 : 5 }),
    execute: async () => ({ raw: [{}] }),
  };
  for (const step of [
    ...['select', 'addSelect', 'where', 'andWhere'],
    ...['insert', 'into', 'values', 'orIgnore', 'returning'],
  ]) {
    query[step] = () => query;
  }
  const manager = {
    createQueryBuilder: () => query,
    upsert: async () => undefined,
    insert: async (target: unknown, row: OutboxEvent) => {
      if (target === OutboxEvent) {
        envelopes.push(row.envelope);
      }
    },
  } as unknown as EntityManager;
  const dataSource = {
    transaction: (work: (m: EntityManager) => Promise<unknown>) => work(manager),
  } as unknown as DataSource;

  await run(dataSource, { notify: () => undefined } as unknown as OutboxRelay);
  const found = envelopes.find((envelope) => envelope.type === type);
  if (!found) {
    throw new Error(`${type} absent de l'outbox`);
  }
  return found;
}

const review = (
  type: string,
  changes: Partial<ArticleSubmittedPayload> = {},
  medianCents: number | null = null,
) =>
  outboxed(type, medianCents, (dataSource, relay) =>
    new ModerationService(dataSource, relay).review(
      createEvent(EventTypes.ARTICLE_SUBMITTED, 'catalog-service', { ...article, ...changes }),
    ),
  );

/** COL-34 : les événements de moderation-service respectent les contrats de ses consommateurs. */
describe('Contrats : événements produits par moderation-service', () => {
  it('respecte pacts/*-moderation-service.json', () =>
    verifyEvents(SERVICE_NAME, {
      'article.approved': () => review(EventTypes.ARTICLE_APPROVED),
      'article.rejected': () => review(EventTypes.ARTICLE_REJECTED, { photoUrls: [] }),
      'article.review_required': () => review(EventTypes.ARTICLE_REVIEW_REQUIRED, {}, 1_000),
      'fraud.alert (prix anormal)': () => review(EventTypes.FRAUD_ALERT, {}, 1_000),
      'fraud.alert (variation de prix)': () =>
        outboxed(EventTypes.FRAUD_ALERT, null, (dataSource, relay) =>
          new PriceChangesService(dataSource, relay).analyse(
            createEvent(EventTypes.ARTICLE_PRICE_CHANGED, 'catalog-service', priceChange),
          ),
        ),
    }));
});
