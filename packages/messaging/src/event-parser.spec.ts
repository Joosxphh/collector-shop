import { createEvent, EventTypes } from '@collector/contracts';
import { isText, isUuid, parseEnvelope, UnprocessableMessageError } from './event-parser';

const event = createEvent(
  EventTypes.ARTICLE_APPROVED,
  'moderation-service',
  { articleId: 'a1', moderatorId: 'mod-1' },
  { correlationId: 'corr-1' },
);
const toBuffer = (value: unknown) => Buffer.from(JSON.stringify(value));
const parse = (content: Buffer) => parseEnvelope(content, [EventTypes.ARTICLE_APPROVED]);

describe('parseEnvelope', () => {
  it('lit une enveloppe et ne garde que les champs du contrat', () => {
    expect(parse(toBuffer({ ...event, extra: true }))).toEqual(event);
  });

  it('accepte une enveloppe sans correlationId', () => {
    expect(parse(toBuffer({ ...event, correlationId: undefined }))).not.toHaveProperty(
      'correlationId',
    );
  });

  it.each<[string, Buffer, string]>([
    ['JSON invalide', Buffer.from('{'), 'JSON invalide'],
    ['tableau', toBuffer([event]), 'enveloppe attendue'],
    ['type inattendu', toBuffer({ ...event, type: 'fraud.alert' }), 'non pris en charge'],
    ['version inconnue', toBuffer({ ...event, version: 2 }), 'version'],
    ['sans source', toBuffer({ ...event, source: ' ' }), 'source'],
    ['correlationId numérique', toBuffer({ ...event, correlationId: 1 }), 'correlationId'],
    ['sans payload', toBuffer({ ...event, payload: null }), 'payload manquant'],
  ])('écarte un message invalide (%s)', (_case, content, message) => {
    expect(() => parse(content)).toThrow(UnprocessableMessageError);
    expect(() => parse(content)).toThrow(message);
  });
});

it('isText et isUuid refusent les valeurs vides ou mal formées', () => {
  expect([isText('a'), isText(' '), isText(1)]).toEqual([true, false, false]);
  expect([isUuid(event.eventId), isUuid('42'), isUuid(null)]).toEqual([true, false, false]);
});
