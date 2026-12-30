import { EventTypes } from '@collector/contracts';
import { isText, isUuid, parseEnvelope } from '@collector/messaging';
import { Matchers } from '@pact-foundation/pact';
import { anUuid, envelope, eventPact, toBuffer } from '../../../../tests/contract/pact';

const { regex, string } = Matchers;

/**
 * COL-34 : AUCUN service ne consomme fraud.alert aujourd'hui. Ce contrat provisoire, au nom d'un
 * consommateur futur, fige ce que le README promet pour que le producteur ne le casse pas sans le
 * voir. À remplacer par un test du vrai consommateur dès qu'il existe (docs/tests/contrats.md).
 */
describe('Contrat provisoire : futur consommateur de fraud.alert', () => {
  const pact = eventPact('fraud-alert-futur-consommateur', 'moderation-service');

  // Deux fonctions du producteur émettent cet événement : une interaction pour chacune.
  it.each(['fraud.alert (prix anormal)', 'fraud.alert (variation de prix)'])('%s', (description) =>
    pact
      .expectsToReceive(description)
      .withContent(
        envelope(EventTypes.FRAUD_ALERT, {
          articleId: anUuid(),
          sellerId: string('vendeur-1'),
          severity: regex('low|medium|high', 'medium'),
          reason: string('PRIX_ANORMAL'),
        }),
      )
      .verify(async ({ contents }) => {
        const { payload } = parseEnvelope(toBuffer(contents), [EventTypes.FRAUD_ALERT]);
        expect(isUuid(payload.articleId)).toBe(true);
        expect([payload.sellerId, payload.severity, payload.reason].every(isText)).toBe(true);
      }),
  );
});
