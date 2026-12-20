import { readModerationConfig } from './moderation.config';

describe('readModerationConfig', () => {
  it('exige 5 articles approuvés par défaut', () => {
    expect(readModerationConfig({})).toEqual({ minApprovedArticles: 5 });
  });

  it('lit MODERATION_MIN_APPROVED_ARTICLES', () => {
    const env = { MODERATION_MIN_APPROVED_ARTICLES: '12' };
    expect(readModerationConfig(env)).toEqual({ minApprovedArticles: 12 });
  });

  it.each(['0', '-1', 'abc'])('refuse une valeur invalide : %s', (value) => {
    expect(() => readModerationConfig({ MODERATION_MIN_APPROVED_ARTICLES: value })).toThrow(
      'MODERATION_MIN_APPROVED_ARTICLES',
    );
  });
});
