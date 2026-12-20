import { createEvent, EventTypes } from '@collector/contracts';
import { UnprocessableMessageError } from '@collector/messaging';
import { parseArticlePublished } from './article-published';

const ID = '5b1f3f0e-0000-4000-8000-000000000001';
const event = createEvent(EventTypes.ARTICLE_PUBLISHED, 'catalog-service', {
  articleId: ID,
  sellerId: 'vendeur-1',
  title: 'K7 V2000',
  categoryId: ID,
  price: { amountInCents: 1_500, currency: 'EUR' },
  publishedAt: '2026-12-20T10:00:00.000Z',
});
const parse = (value: unknown) => parseArticlePublished(Buffer.from(JSON.stringify(value)));

describe('parseArticlePublished', () => {
  it('lit un événement et ne garde que les champs du contrat', () => {
    expect(parse({ ...event, payload: { ...event.payload, extra: true } })).toEqual(event);
  });

  it.each([
    ['eventId', { ...event, eventId: '42' }],
    ['articleId', { ...event, payload: { ...event.payload, articleId: 'a1' } }],
    ['categoryId', { ...event, payload: { ...event.payload, categoryId: undefined } }],
    ['title', { ...event, payload: { ...event.payload, title: ' ' } }],
    ['price', { ...event, payload: { ...event.payload, price: 15 } }],
  ])('écarte un message dont %s est invalide', (field, value) => {
    expect(() => parse(value)).toThrow(UnprocessableMessageError);
    expect(() => parse(value)).toThrow(field);
  });
});
