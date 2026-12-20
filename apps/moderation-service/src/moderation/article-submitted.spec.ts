import { createEvent, EventTypes } from '@collector/contracts';
import { UnprocessableMessageError } from '@collector/messaging';
import { parseArticleSubmitted } from './article-submitted';

const valid = createEvent(EventTypes.ARTICLE_SUBMITTED, 'catalog-service', {
  articleId: '0b9c4c1e-5c0e-4b8e-9d55-2f4ad5a1f001',
  sellerId: 'vendeur-1',
  categoryId: '0b9c4c1e-5c0e-4b8e-9d55-2f4ad5a1f002',
  title: 'Affiche',
  description: 'Affiche signée',
  photoUrls: ['https://images.collector.test/affiche.jpg'],
  price: { amountInCents: 6_000, currency: 'EUR' },
});
const toBuffer = (value: unknown) => Buffer.from(JSON.stringify(value));
const withPayload = (changes: object) =>
  toBuffer({ ...valid, payload: { ...valid.payload, ...changes } });

describe('parseArticleSubmitted', () => {
  it('lit un message conforme et ne garde que les champs du contrat', () => {
    expect(parseArticleSubmitted(withPayload({ extra: true }))).toEqual(valid);
  });

  it('laisse aux règles de modération une description, des photos ou un prix non conformes', () => {
    const payload = {
      description: '',
      photoUrls: [],
      price: { amountInCents: -1, currency: 'EUR' },
    };
    expect(parseArticleSubmitted(withPayload(payload)).payload).toMatchObject(payload);
  });

  it.each<[string, Buffer, string]>([
    ['eventId non UUID', toBuffer({ ...valid, eventId: '42' }), 'eventId'],
    ['articleId non UUID', withPayload({ articleId: '42' }), 'articleId'],
    ['sans catégorie', withPayload({ categoryId: undefined }), 'categoryId'],
    ['sans vendeur', withPayload({ sellerId: ' ' }), 'sellerId'],
    ['sans description', withPayload({ description: undefined }), 'description'],
    ['photos illisibles', withPayload({ photoUrls: [1] }), 'photoUrls'],
    ['sans prix', withPayload({ price: undefined }), 'price'],
    ['prix décimal', withPayload({ price: { amountInCents: 1.5, currency: 'EUR' } }), 'price'],
    ['prix hors bornes', withPayload({ price: { amountInCents: 2e10, currency: 'EUR' } }), 'price'],
    ['autre devise', withPayload({ price: { amountInCents: 100, currency: 'USD' } }), 'price'],
  ])('écarte un message invalide (%s)', (_case, content, message) => {
    expect(() => parseArticleSubmitted(content)).toThrow(UnprocessableMessageError);
    expect(() => parseArticleSubmitted(content)).toThrow(message);
  });
});
