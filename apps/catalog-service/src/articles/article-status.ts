/**
 * Cycle de vie d'un article :
 *   SOUMIS (création par le vendeur, US-06) -> EN_REVUE (modération) -> PUBLIE ou REJETE.
 * Le passage à PUBLIE ou REJETE suit la décision de moderation-service (COL-15).
 * Seuls les articles PUBLIE sont visibles dans le catalogue public (US-04).
 */
export enum ArticleStatus {
  SOUMIS = 'SOUMIS',
  EN_REVUE = 'EN_REVUE',
  PUBLIE = 'PUBLIE',
  REJETE = 'REJETE',
}
