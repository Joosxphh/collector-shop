import { EventTypes } from '@collector/contracts';
import type { MessagingService } from '@collector/messaging';
import { Matchers } from '@pact-foundation/pact';
import { Logger } from '@nestjs/common';
import { anUuid, envelope, eventPact, toBuffer } from '../../../../tests/contract/pact';
import { ModerationResultsConsumer } from '../../src/moderation/moderation-results.consumer';
import type { ModerationResultsService } from '../../src/moderation/moderation-results.service';
import { SERVICE_NAME } from '../../src/service.constants';

const { eachLike, string } = Matchers;

/** COL-34 : ce que le catalogue attend des résultats de modération (COL-15). */
describe('Contrat : catalog-service consomme moderation-service', () => {
  const pact = eventPact(SERVICE_NAME, 'moderation-service');
  const apply = jest.fn(async (_event: unknown) => 'apply');
  const consumer = new ModerationResultsConsumer(
    {} as MessagingService,
    { apply } as unknown as ModerationResultsService,
  );

  beforeAll(() => jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined));
  beforeEach(() => apply.mockClear());

  it.each([
    [EventTypes.ARTICLE_APPROVED, { articleId: anUuid(), moderatorId: string('moderateur') }],
    [
      EventTypes.ARTICLE_REJECTED,
      {
        articleId: anUuid(),
        moderatorId: string('moderateur'),
        reasons: eachLike('PHOTO_MANQUANTE'),
      },
    ],
    [
      EventTypes.ARTICLE_REVIEW_REQUIRED,
      { articleId: anUuid(), reasons: eachLike('PRIX_ANORMAL') },
    ],
  ])('%s', (type, payload) =>
    pact
      .expectsToReceive(type)
      .withContent(envelope(type, payload))
      .verify(async ({ contents }) => {
        await consumer['process'](toBuffer(contents));
        // Le message passe la validation, et le service en reçoit tous les champs.
        expect(apply).toHaveBeenCalledWith(contents);
      }),
  );
});
