import { EventTypes } from '@collector/contracts';
import type { MessagingService } from '@collector/messaging';
import { Logger } from '@nestjs/common';
import { Matchers } from '@pact-foundation/pact';
import {
  aDate,
  anUuid,
  envelope,
  euros,
  eventPact,
  toBuffer,
} from '../../../../tests/contract/pact';
import type { NotifierService } from '../../src/notifications/notifier.service';
import { PriceChangesConsumer } from '../../src/notifications/price-changes.consumer';
import { PublishedArticlesConsumer } from '../../src/notifications/published-articles.consumer';
import { SERVICE_NAME } from '../../src/service.constants';

const { string } = Matchers;

/** COL-34 : ce que notification-service attend du catalogue (US-11, US-12). */
describe('Contrat : notification-service consomme catalog-service', () => {
  const pact = eventPact(SERVICE_NAME, 'catalog-service');
  const notify = jest.fn(async () => 'already-processed');
  const notifier = { notify } as unknown as NotifierService;

  beforeAll(() => jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined));
  beforeEach(() => notify.mockClear());

  it('article.published', () =>
    pact
      .expectsToReceive(EventTypes.ARTICLE_PUBLISHED)
      .withContent(
        envelope(EventTypes.ARTICLE_PUBLISHED, {
          articleId: anUuid(),
          sellerId: string('vendeur-1'),
          title: string('Affiche signée'),
          categoryId: anUuid(),
          price: euros(12_000),
          publishedAt: aDate(),
        }),
      )
      .verify(async ({ contents }) => {
        const consumer = new PublishedArticlesConsumer({} as MessagingService, notifier);
        await consumer['process'](toBuffer(contents));
        expect(notify).toHaveBeenCalledWith(
          expect.any(String),
          expect.objectContaining({
            articleTitle: 'Affiche signée',
            message: 'Nouvel article à 120 € dans une catégorie que vous suivez',
          }),
          expect.any(Function),
        );
      }));

  it('article.price_changed', () =>
    pact
      .expectsToReceive(EventTypes.ARTICLE_PRICE_CHANGED)
      .withContent(
        envelope(EventTypes.ARTICLE_PRICE_CHANGED, {
          articleId: anUuid(),
          sellerId: string('vendeur-1'),
          title: string('Affiche signée'),
          previousPrice: euros(12_000),
          newPrice: euros(9_500),
        }),
      )
      .verify(async ({ contents }) => {
        const consumer = new PriceChangesConsumer({} as MessagingService, notifier);
        await consumer['process'](toBuffer(contents));
        expect(notify).toHaveBeenCalledWith(
          expect.any(String),
          expect.objectContaining({
            articleTitle: 'Affiche signée',
            message: 'Prix en baisse : 120 € → 95 €',
          }),
          expect.any(Function),
        );
      }));
});
