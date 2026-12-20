import { readModerationConfig } from './moderation.config';

describe('readModerationConfig', () => {
  it('exige 5 articles approuvés et tolère 50 % de variation de prix par défaut', () => {
    expect(readModerationConfig({})).toEqual({
      minApprovedArticles: 5,
      maxPriceVariationPercent: 50,
    });
  });

  it('lit les seuils dans l’environnement', () => {
    const env = {
      MODERATION_MIN_APPROVED_ARTICLES: '12',
      MODERATION_MAX_PRICE_VARIATION_PERCENT: '30',
    };
    expect(readModerationConfig(env)).toEqual({
      minApprovedArticles: 12,
      maxPriceVariationPercent: 30,
    });
  });

  it.each(['MODERATION_MIN_APPROVED_ARTICLES', 'MODERATION_MAX_PRICE_VARIATION_PERCENT'])(
    'refuse une valeur invalide de %s',
    (name) => {
      for (const value of ['0', '-1', 'abc']) {
        expect(() => readModerationConfig({ [name]: value })).toThrow(name);
      }
    },
  );
});
