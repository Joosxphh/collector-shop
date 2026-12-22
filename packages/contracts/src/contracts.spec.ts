import {
  ALL_EVENT_TYPES,
  createEvent,
  ENVELOPE_VERSION,
  EVENTS_EXCHANGE,
  EVENTS_EXCHANGE_TYPE,
  EventTypes,
} from './index';

describe('contrats des événements', () => {
  it("déclare l'exchange topic collector.events", () => {
    expect(EVENTS_EXCHANGE).toBe('collector.events');
    expect(EVENTS_EXCHANGE_TYPE).toBe('topic');
  });

  it('expose les sept types attendus, uniques et utilisables comme clés de routage', () => {
    expect([...ALL_EVENT_TYPES].sort()).toEqual([
      'article.approved',
      'article.price_changed',
      'article.published',
      'article.rejected',
      'article.review_required',
      'article.submitted',
      'fraud.alert',
    ]);
    expect(new Set(ALL_EVENT_TYPES).size).toBe(ALL_EVENT_TYPES.length);
    for (const type of ALL_EVENT_TYPES) {
      expect(type).toMatch(/^[a-z]+\.[a-z_]+$/);
    }
  });

  it('construit une enveloppe complète avec createEvent', () => {
    const occurredAt = new Date('2026-01-15T10:00:00.000Z');

    const event = createEvent(
      EventTypes.ARTICLE_REJECTED,
      'moderation-service',
      { articleId: 'a-1', moderatorId: 'm-1', reasons: ['PHOTO_MANQUANTE'] },
      { correlationId: 'corr-1', occurredAt },
    );

    expect(event).toEqual({
      eventId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      type: 'article.rejected',
      version: ENVELOPE_VERSION,
      occurredAt: '2026-01-15T10:00:00.000Z',
      source: 'moderation-service',
      correlationId: 'corr-1',
      payload: { articleId: 'a-1', moderatorId: 'm-1', reasons: ['PHOTO_MANQUANTE'] },
    });
  });

  it("omet correlationId lorsqu'il n'est pas fourni", () => {
    const event = createEvent(EventTypes.FRAUD_ALERT, 'catalog-service', {
      sellerId: 's-1',
      severity: 'high',
      reason: 'Prix anormalement bas',
    });

    expect(event).not.toHaveProperty('correlationId');
  });
});
