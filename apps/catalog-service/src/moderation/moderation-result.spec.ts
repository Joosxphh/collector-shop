import { createEvent, EventTypes } from '@collector/contracts';
import { UnprocessableMessageError } from '@collector/messaging';
import { ArticleStatus } from '../articles/article-status';
import { decideTransition, parseModerationResult } from './moderation-result';

const ARTICLE_ID = '0b9c4c1e-5c0e-4b8e-9d55-2f4ad5a1f001';
const toBuffer = (value: unknown) => Buffer.from(JSON.stringify(value));

describe('parseModerationResult', () => {
  it('lit une approbation conforme au contrat', () => {
    const event = createEvent(
      EventTypes.ARTICLE_APPROVED,
      'moderation-service',
      { articleId: ARTICLE_ID, moderatorId: 'mod-1' },
      { correlationId: 'corr-1' },
    );
    expect(parseModerationResult(toBuffer(event))).toEqual(event);
  });

  it('lit un rejet et ses motifs, sans correlationId', () => {
    const event = createEvent(EventTypes.ARTICLE_REJECTED, 'moderation-service', {
      articleId: ARTICLE_ID,
      moderatorId: 'mod-1',
      reasons: ['PHOTO_MANQUANTE', 'PRIX_INVALIDE'],
    });
    expect(parseModerationResult(toBuffer(event))).toEqual(event);
  });

  it('lit une mise en revue', () => {
    const event = createEvent(EventTypes.ARTICLE_REVIEW_REQUIRED, 'moderation-service', {
      articleId: ARTICLE_ID,
      reasons: ['PRIX_ANORMAL'],
    });
    expect(parseModerationResult(toBuffer(event))).toEqual(event);
  });

  it('ne conserve que les champs du contrat', () => {
    const event = createEvent(EventTypes.ARTICLE_APPROVED, 'moderation-service', {
      articleId: ARTICLE_ID,
      moderatorId: 'mod-1',
    });
    const parsed = parseModerationResult(
      toBuffer({ ...event, extra: true, payload: { ...event.payload, extra: true } }),
    );
    expect(parsed).toEqual(event);
  });

  const valid = createEvent(EventTypes.ARTICLE_REJECTED, 'moderation-service', {
    articleId: ARTICLE_ID,
    moderatorId: 'mod-1',
    reasons: ['PRIX_INVALIDE'],
  });

  it.each<[string, Buffer, string]>([
    ['JSON invalide', Buffer.from('{pas du json'), 'JSON invalide'],
    ['tableau', toBuffer([valid]), 'enveloppe attendue'],
    ['autre type', toBuffer({ ...valid, type: 'article.submitted' }), 'non pris en charge'],
    ['version inconnue', toBuffer({ ...valid, version: 2 }), 'version'],
    ['sans eventId', toBuffer({ ...valid, eventId: '' }), 'eventId'],
    ['sans payload', toBuffer({ ...valid, payload: null }), 'payload manquant'],
    [
      'articleId non UUID',
      toBuffer({ ...valid, payload: { ...valid.payload, articleId: '42' } }),
      'articleId',
    ],
    [
      'sans modérateur',
      toBuffer({ ...valid, payload: { ...valid.payload, moderatorId: ' ' } }),
      'moderatorId',
    ],
    [
      'rejet sans motif',
      toBuffer({ ...valid, payload: { articleId: ARTICLE_ID, moderatorId: 'mod-1' } }),
      'reasons',
    ],
    ['motifs vides', toBuffer({ ...valid, payload: { ...valid.payload, reasons: [] } }), 'reasons'],
  ])('écarte un message invalide (%s)', (_case, content, message) => {
    expect(() => parseModerationResult(content)).toThrow(UnprocessableMessageError);
    expect(() => parseModerationResult(content)).toThrow(message);
  });
});

describe('decideTransition', () => {
  it.each([
    [ArticleStatus.SOUMIS, EventTypes.ARTICLE_APPROVED, 'apply'],
    [ArticleStatus.EN_REVUE, EventTypes.ARTICLE_APPROVED, 'apply'],
    [ArticleStatus.SOUMIS, EventTypes.ARTICLE_REJECTED, 'apply'],
    [ArticleStatus.EN_REVUE, EventTypes.ARTICLE_REJECTED, 'apply'],
    [ArticleStatus.SOUMIS, EventTypes.ARTICLE_REVIEW_REQUIRED, 'apply'],
    [ArticleStatus.EN_REVUE, EventTypes.ARTICLE_REVIEW_REQUIRED, 'already-applied'],
    [ArticleStatus.PUBLIE, EventTypes.ARTICLE_REVIEW_REQUIRED, 'already-applied'],
    [ArticleStatus.REJETE, EventTypes.ARTICLE_REVIEW_REQUIRED, 'already-applied'],
    [ArticleStatus.PUBLIE, EventTypes.ARTICLE_APPROVED, 'already-applied'],
    [ArticleStatus.REJETE, EventTypes.ARTICLE_REJECTED, 'already-applied'],
    [ArticleStatus.PUBLIE, EventTypes.ARTICLE_REJECTED, 'conflict'],
    [ArticleStatus.REJETE, EventTypes.ARTICLE_APPROVED, 'conflict'],
  ] as const)('%s + %s -> %s', (status, type, expected) => {
    expect(decideTransition(status, type)).toBe(expected);
  });
});
