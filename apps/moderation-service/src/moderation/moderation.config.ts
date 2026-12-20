import { positiveInt } from '@collector/messaging';

export interface ModerationConfig {
  /**
   * Nombre d'articles approuvés à partir duquel la médiane d'une catégorie est jugée
   * représentative ; en dessous, le prix n'est pas contrôlé.
   */
  minApprovedArticles: number;
}

export const DEFAULT_MIN_APPROVED_ARTICLES = 5;

export function readModerationConfig(env: NodeJS.ProcessEnv = process.env): ModerationConfig {
  return {
    minApprovedArticles: positiveInt(
      env.MODERATION_MIN_APPROVED_ARTICLES,
      DEFAULT_MIN_APPROVED_ARTICLES,
      'MODERATION_MIN_APPROVED_ARTICLES',
    ),
  };
}
