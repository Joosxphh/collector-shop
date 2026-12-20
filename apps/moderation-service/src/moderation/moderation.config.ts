import { positiveInt } from '@collector/messaging';

export interface ModerationConfig {
  /**
   * Nombre d'articles approuvés à partir duquel la médiane d'une catégorie est jugée
   * représentative ; en dessous, le prix n'est pas contrôlé.
   */
  minApprovedArticles: number;
  /** Variation de prix (en %, à la hausse ou à la baisse) au-delà de laquelle une alerte part. */
  maxPriceVariationPercent: number;
}

export const DEFAULT_MIN_APPROVED_ARTICLES = 5;
export const DEFAULT_MAX_PRICE_VARIATION_PERCENT = 50;

export function readModerationConfig(env: NodeJS.ProcessEnv = process.env): ModerationConfig {
  return {
    minApprovedArticles: positiveInt(
      env.MODERATION_MIN_APPROVED_ARTICLES,
      DEFAULT_MIN_APPROVED_ARTICLES,
      'MODERATION_MIN_APPROVED_ARTICLES',
    ),
    maxPriceVariationPercent: positiveInt(
      env.MODERATION_MAX_PRICE_VARIATION_PERCENT,
      DEFAULT_MAX_PRICE_VARIATION_PERCENT,
      'MODERATION_MAX_PRICE_VARIATION_PERCENT',
    ),
  };
}
