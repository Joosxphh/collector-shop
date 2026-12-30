import { type CollectorEvent, createEvent, EventTypes } from '@collector/contracts';
import { OutboxEvent, type OutboxRelay } from '@collector/messaging';
import type { DataSource, EntityManager, Repository } from 'typeorm';
import { verifyEvents } from '../../../../tests/contract/pact';
import { ArticleStatus } from '../../src/articles/article-status';
import { Article } from '../../src/articles/article.entity';
import { ArticlesService } from '../../src/articles/articles.service';
import type { PriceHistory } from '../../src/articles/price-history.entity';
import type { CategoriesService } from '../../src/categories/categories.service';
import { ModerationResultsService } from '../../src/moderation/moderation-results.service';
import { SERVICE_NAME } from '../../src/service.constants';
import { Shop } from '../../src/shops/shop.entity';
import type { ShopsService } from '../../src/shops/shops.service';

const ARTICLE_ID = '5f0c1c52-7a53-4b0c-8a36-0d2f5c1b7e01';
const CATEGORY_ID = '5f0c1c52-7a53-4b0c-8a36-0d2f5c1b7e02';
const seller = { id: 'vendeur-1', roles: ['vendeur'] };
const shop = Object.assign(new Shop(), { id: 'shop-1', sellerId: seller.id, name: 'Vintage 80s' });

const storedArticle = (status: ArticleStatus) =>
  Object.assign(new Article(), {
    id: ARTICLE_ID,
    shopId: shop.id,
    sellerId: seller.id,
    categoryId: CATEGORY_ID,
    title: 'Poster dédicacé',
    priceCents: 10_000,
    shippingCents: 800,
    status,
  });

/**
 * Exécute le vrai service sur une base simulée et renvoie l'enveloppe insérée dans l'outbox (le
 * relais la publie ensuite sans la modifier).
 */
async function outboxed(
  stored: Article | null,
  run: (dataSource: DataSource, relay: OutboxRelay) => Promise<unknown>,
): Promise<CollectorEvent> {
  const envelopes: CollectorEvent[] = [];
  const manager = {
    findOne: async () => stored,
    findOneBy: async () => shop,
    create: (entity: new () => object, data: object) => Object.assign(new entity(), data),
    save: async (entity: Article | PriceHistory) => {
      entity.assignId();
      return entity;
    },
    insert: async (target: unknown, row: OutboxEvent) => {
      expect(target).toBe(OutboxEvent);
      envelopes.push(row.envelope);
    },
  } as unknown as EntityManager;
  const dataSource = {
    transaction: (work: (m: EntityManager) => Promise<unknown>) => work(manager),
  } as unknown as DataSource;

  await run(dataSource, { notify: () => undefined } as unknown as OutboxRelay);
  expect(envelopes).toHaveLength(1);
  return envelopes[0];
}

const articles = (dataSource: DataSource, relay: OutboxRelay) =>
  new ArticlesService(
    {} as Repository<Article>,
    dataSource,
    { getOwnedShop: async () => shop } as unknown as ShopsService,
    { exists: async () => true } as unknown as CategoriesService,
    relay,
  );

/** COL-34 : les événements du catalogue respectent les contrats de ses consommateurs. */
describe('Contrats : événements produits par catalog-service', () => {
  it('respecte pacts/*-catalog-service.json', () =>
    verifyEvents(SERVICE_NAME, {
      'article.submitted': () =>
        outboxed(null, (dataSource, relay) =>
          articles(dataSource, relay).submit(seller, {
            shopId: shop.id,
            categoryId: CATEGORY_ID,
            title: 'Poster dédicacé',
            description: 'Affiche originale signée',
            priceCents: 10_000,
            shippingCents: 800,
            photoUrls: ['https://images.collector.test/a.jpg'],
          }),
        ),
      'article.price_changed': () =>
        outboxed(storedArticle(ArticleStatus.PUBLIE), (dataSource, relay) =>
          articles(dataSource, relay).changePrice(seller, ARTICLE_ID, 8_000),
        ),
      'article.published': () =>
        outboxed(storedArticle(ArticleStatus.SOUMIS), (dataSource, relay) =>
          new ModerationResultsService(dataSource, relay).apply(
            createEvent(EventTypes.ARTICLE_APPROVED, 'moderation-service', {
              articleId: ARTICLE_ID,
              moderatorId: 'moderateur',
            }),
          ),
        ),
    }));
});
