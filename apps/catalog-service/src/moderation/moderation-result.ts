import { type CollectorEvent, ENVELOPE_VERSION, EventTypes } from '@collector/contracts';
import { ArticleStatus } from '../articles/article-status';

/** Décision de moderation-service : article.approved ou article.rejected. */
export type ModerationResult = CollectorEvent<
  typeof EventTypes.ARTICLE_APPROVED | typeof EventTypes.ARTICLE_REJECTED
>;

/**
 * Message qui ne pourra jamais être traité, quel que soit le nombre d'essais (contenu
 * invalide, article inconnu, décision incompatible) : il part directement en file de
 * lettres mortes au lieu d'être remis en file.
 */
export class UnprocessableMessageError extends Error {
  override readonly name = 'UnprocessableMessageError';
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

function invalid(message: string): never {
  throw new UnprocessableMessageError(message);
}

/**
 * Lit et valide une décision de modération (enveloppe de @collector/contracts). Le contenu
 * vient d'un autre service : rien n'est supposé, chaque champ utilisé est contrôlé.
 */
export function parseModerationResult(content: Buffer): ModerationResult {
  let data: unknown;
  try {
    data = JSON.parse(content.toString('utf8'));
  } catch {
    invalid('contenu JSON invalide');
  }
  if (!isRecord(data)) {
    invalid('enveloppe attendue (objet JSON)');
  }
  const { eventId, type, version, occurredAt, source, correlationId, payload } = data;
  if (type !== EventTypes.ARTICLE_APPROVED && type !== EventTypes.ARTICLE_REJECTED) {
    invalid(`type d'événement non pris en charge : ${String(type)}`);
  }
  if (version !== ENVELOPE_VERSION) {
    invalid(`version d'enveloppe non prise en charge : ${String(version)}`);
  }
  if (!isText(eventId) || !isText(occurredAt) || !isText(source)) {
    invalid('eventId, occurredAt et source sont obligatoires');
  }
  if (correlationId !== undefined && typeof correlationId !== 'string') {
    invalid('correlationId doit être une chaîne');
  }
  if (!isRecord(payload)) {
    invalid('payload manquant');
  }
  const { articleId, moderatorId, reason } = payload;
  if (typeof articleId !== 'string' || !UUID.test(articleId)) {
    invalid('payload.articleId doit être un UUID');
  }
  if (!isText(moderatorId)) {
    invalid('payload.moderatorId est obligatoire');
  }

  const envelope = {
    eventId,
    version: ENVELOPE_VERSION as typeof ENVELOPE_VERSION,
    occurredAt,
    source,
    ...(correlationId ? { correlationId } : {}),
  };
  if (type === EventTypes.ARTICLE_APPROVED) {
    return { ...envelope, type, payload: { articleId, moderatorId } };
  }
  if (!isText(reason)) {
    invalid('payload.reason est obligatoire pour un rejet');
  }
  return { ...envelope, type, payload: { articleId, moderatorId, reason } };
}

/**
 * Effet d'une décision selon le statut courant de l'article :
 * - apply : article en attente (SOUMIS ou EN_REVUE), la décision s'applique ;
 * - already-applied : statut déjà atteint, message en double (livraison au moins une fois) ;
 * - conflict : décision contraire à une décision déjà appliquée (publié puis rejeté, etc.).
 */
export type TransitionDecision = 'apply' | 'already-applied' | 'conflict';

export function targetStatus(type: ModerationResult['type']): ArticleStatus {
  return type === EventTypes.ARTICLE_APPROVED ? ArticleStatus.PUBLIE : ArticleStatus.REJETE;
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
  return 'conflict';
}
