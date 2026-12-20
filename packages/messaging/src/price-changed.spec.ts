import { createEvent, EventTypes } from '@collector/contracts';
import { parseEnvelope, UnprocessableMessageError } from './event-parser';
import { parsePriceChanged } from './price-changed';

const event = createEvent(EventTypes.ARTICLE_PRICE_CHANGED, 'catalog-service', {
  articleId: '5b1f3f0e-0000-4000-8000-000000000001',
  sellerId: 'vendeur-1',
  title: 'Figurine Star Wars 1978',
  previousPrice: { amountInCents: 12_000, currency: 'EUR' },
  newPrice: { amountInCents: 9_500, currency: 'EUR' },
});
const parse = (value: unknown) =>
  parsePriceChanged(
    parseEnvelope(Buffer.from(JSON.stringify(value)), [EventTypes.ARTICLE_PRICE_CHANGED]),
  );
const withPayload = (overrides: object) => ({
  ...event,
  payload: { ...event.payload, ...overrides },
});

describe('parsePriceChanged (US-09, US-12)', () => {
  it('lit un changement de prix et ne garde que les champs du contrat', () => {
    expect(parse(withPayload({ extra: true }))).toEqual(event);
  });

  it.each<[string, object, string]>([
    ['eventId non UUID', { ...event, eventId: '42' }, 'eventId'],
    ['date illisible', { ...event, occurredAt: 'hier' }, 'occurredAt'],
    ['article non UUID', withPayload({ articleId: 'a1' }), 'articleId'],
    ['sans vendeur', withPayload({ sellerId: ' ' }), 'sellerId'],
    ['sans titre', withPayload({ title: undefined }), 'title'],
    [
      'ancien prix nul',
      withPayload({ previousPrice: { ...event.payload.newPrice, amountInCents: 0 } }),
      'previousPrice',
    ],
    ['ancien prix absent', withPayload({ previousPrice: undefined }), 'previousPrice'],
    [
      'nouveau prix décimal',
      withPayload({ newPrice: { amountInCents: 9.5, currency: 'EUR' } }),
      'newPrice',
    ],
    [
      'devise inconnue',
      withPayload({ newPrice: { amountInCents: 9_500, currency: 'USD' } }),
      'newPrice',
    ],
    [
      'nouveau prix hors bornes',
      withPayload({ newPrice: { amountInCents: 2 ** 31, currency: 'EUR' } }),
      'newPrice',
    ],
  ])('écarte un message invalide (%s)', (_case, value, message) => {
    expect(() => parse(value)).toThrow(UnprocessableMessageError);
    expect(() => parse(value)).toThrow(message);
  });
});
