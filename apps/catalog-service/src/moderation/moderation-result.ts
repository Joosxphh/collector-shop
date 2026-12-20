import { type CollectorEvent, EventTypes } from '@collector/contracts';
import { invalid, isText, isUuid, parseEnvelope } from '@collector/messaging';
import { ArticleStatus } from '../articles/article-status';

/** Événements de moderation-service suivis par le catalogue. */
export const MODERATION_RESULT_TYPES = [
  EventTypes.ARTICLE_APPROVED,
  EventTypes.ARTICLE_REJECTED,
  EventTypes.ARTICLE_REVIEW_REQUIRED,
] as const;

/** Résultat de modération : décision (approuvé, rejeté) ou mise en revue manuelle. */
export type ModerationResult = CollectorEvent<(typeof MODERATION_RESULT_TYPES)[number]>;

/**
 * Lit et valide un résultat de modération. Le contenu vient d'un autre service : rien n'est
 * supposé, chaque champ utilisé est contrôlé.
 */
export function parseModerationResult(content: Buffer): ModerationResult {
  const { type, payload, ...envelope } = parseEnvelope(content, MODERATION_RESULT_TYPES);
  const { articleId, moderatorId, reasons } = payload;
  if (!isUuid(articleId)) {
    invalid('payload.articleId doit être un UUID');
  }
  if (type === EventTypes.ARTICLE_REVIEW_REQUIRED) {
    return { ...envelope, type, payload: { articleId, reasons: parseReasons(reasons) } };
  }
  if (!isText(moderatorId)) {
    invalid('payload.moderatorId est obligatoire');
  }
  if (type === EventTypes.ARTICLE_APPROVED) {
    return { ...envelope, type, payload: { articleId, moderatorId } };
  }
  return {
    ...envelope,
    type,
    payload: { articleId, moderatorId, reasons: parseReasons(reasons) },
  };
}

function parseReasons(reasons: unknown): string[] {
  if (!Array.isArray(reasons) || reasons.length === 0 || !reasons.every(isText)) {
    invalid('payload.reasons doit contenir au moins un motif');
  }
  return reasons;
}

/**
 * Effet d'un résultat selon le statut courant de l'article :
 * - apply : article en attente (SOUMIS ou EN_REVUE), le résultat s'applique ;
 * - already-applied : statut déjà atteint (message en double, livraison au moins une fois),
 *   ou mise en revue arrivée après la décision, qui la rend sans objet ;
 * - conflict : décision contraire à une décision déjà appliquée (publié puis rejeté, etc.).
 */
export type TransitionDecision = 'apply' | 'already-applied' | 'conflict';

const TARGET_STATUS: Record<ModerationResult['type'], ArticleStatus> = {
  [EventTypes.ARTICLE_APPROVED]: ArticleStatus.PUBLIE,
  [EventTypes.ARTICLE_REJECTED]: ArticleStatus.REJETE,
  [EventTypes.ARTICLE_REVIEW_REQUIRED]: ArticleStatus.EN_REVUE,
};

export function targetStatus(type: ModerationResult['type']): ArticleStatus {
  return TARGET_STATUS[type];
}

export function decideTransition(
  current: ArticleStatus,
  type: ModerationResult['type'],
): TransitionDecision {
  if (current === targetStatus(type)) {
    return 'already-applied';
  }
  if (current === ArticleStatus.SOUMIS || current === ArticleStatus.EN_REVUE) {
    return 'apply';
  }
  return type === EventTypes.ARTICLE_REVIEW_REQUIRED ? 'already-applied' : 'conflict';
}
