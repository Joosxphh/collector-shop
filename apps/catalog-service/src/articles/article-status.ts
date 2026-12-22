/**
 * Cycle de vie d'un article :
 *   SOUMIS (création par le vendeur, US-06) -> PUBLIE ou REJETE (contrôle automatique),
 *   ou SOUMIS -> EN_REVUE (prix anormal, US-07) -> PUBLIE ou REJETE (revue manuelle).
 * Chaque transition suit un événement de moderation-service (COL-15).
 * Seuls les articles PUBLIE sont visibles dans le catalogue public (US-04).
 */
export enum ArticleStatus {
  SOUMIS = 'SOUMIS',
  EN_REVUE = 'EN_REVUE',
  PUBLIE = 'PUBLIE',
  REJETE = 'REJETE',
}
