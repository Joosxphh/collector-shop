import { EventTypes } from '@collector/contracts';
import type { MessagingService } from '@collector/messaging';
import { Logger } from '@nestjs/common';
import { Matchers } from '@pact-foundation/pact';
import { anUuid, envelope, euros, eventPact, toBuffer } from '../../../../tests/contract/pact';
import type { ModerationService } from '../../src/moderation/moderation.service';
import { PriceChangesConsumer } from '../../src/moderation/price-changes.consumer';
import type { PriceChangesService } from '../../src/moderation/price-changes.service';
import { SubmittedArticlesConsumer } from '../../src/moderation/submitted-articles.consumer';
import { SERVICE_NAME } from '../../src/service.constants';

const { eachLike, string } = Matchers;

/** COL-34 : ce que moderation-service attend du catalogue (US-07, US-09). */
describe('Contrat : moderation-service consomme catalog-service', () => {
  const pact = eventPact(SERVICE_NAME, 'catalog-service');

  beforeAll(() => jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined));

  it('article.submitted', () =>
    pact
      .expectsToReceive(EventTypes.ARTICLE_SUBMITTED)
      .withContent(
        envelope(EventTypes.ARTICLE_SUBMITTED, {
          articleId: anUuid(),
          sellerId: string('vendeur-1'),
          categoryId: anUuid(),
          title: string('Affiche signée'),
          description: string('Affiche originale signée'),
          photoUrls: eachLike('https://images.collector.test/1.jpg'),
          price: euros(12_000),
        }),
      )
      .verify(async ({ contents }) => {
        const review = jest.fn(async (_event: unknown) => 'APPROUVE');
        const consumer = new SubmittedArticlesConsumer(
          {} as MessagingService,
          { review } as unknown as ModerationService,
        );
        await consumer['process'](toBuffer(contents));
        expect(review).toHaveBeenCalledWith(contents);
      }));

  it('article.price_changed', () =>
    pact
      .expectsToReceive(EventTypes.ARTICLE_PRICE_CHANGED)
      .withContent(
        envelope(EventTypes.ARTICLE_PRICE_CHANGED, {
          articleId: anUuid(),
          sellerId: string('vendeur-1'),
          // Contrôlé à la réception (parsePriceChanged), même si l'analyse ne s'en sert pas.
          title: string('Affiche signée'),
          previousPrice: euros(12_000),
          newPrice: euros(9_500),
        }),
      )
      .verify(async ({ contents }) => {
        const analyse = jest.fn(async (_event: unknown) => 'normal');
        const consumer = new PriceChangesConsumer(
          {} as MessagingService,
          { analyse } as unknown as PriceChangesService,
        );
        await consumer['process'](toBuffer(contents));
        expect(analyse).toHaveBeenCalledWith(contents);
      }));
});
