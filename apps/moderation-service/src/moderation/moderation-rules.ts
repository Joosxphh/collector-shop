import {
  type ArticleSubmittedPayload,
  type FraudReason,
  FraudReasons,
  type RejectionReason,
  RejectionReasons,
} from '@collector/contracts';
import { containsPersonalContact } from './personal-contact';

export const MIN_DESCRIPTION_LENGTH = 50;
/** Un prix atteignant ce multiple de la médiane de la catégorie est jugé anormal. */
export const ABNORMAL_PRICE_FACTOR = 3;

export enum ModerationOutcome {
  APPROUVE = 'APPROUVE',
  REJETE = 'REJETE',
  EN_REVUE = 'EN_REVUE',
}

export type Verdict =
  | { outcome: ModerationOutcome.APPROUVE; reasons: [] }
  | { outcome: ModerationOutcome.REJETE; reasons: RejectionReason[] }
  | { outcome: ModerationOutcome.EN_REVUE; reasons: FraudReason[] };

type Rule = (article: ArticleSubmittedPayload) => boolean;

/** Règles de rejet : chaque motif s'applique quand sa règle renvoie vrai. */
const REJECTION_RULES: ReadonlyArray<[RejectionReason, Rule]> = [
  [
    RejectionReasons.DESCRIPTION_TROP_COURTE,
    // Longueur en caractères (un emoji compte pour un), sans les espaces autour.
    ({ description }) => Array.from(description.trim()).length < MIN_DESCRIPTION_LENGTH,
  ],
  [RejectionReasons.PHOTO_MANQUANTE, ({ photoUrls }) => photoUrls.length === 0],
  [RejectionReasons.PRIX_INVALIDE, ({ price }) => price.amountInCents <= 0],
  [
    RejectionReasons.COORDONNEES_PERSONNELLES,
    ({ title, description }) => [title, description].some(containsPersonalContact),
  ],
];

/** Sans médiane représentative dans la catégorie (null), aucun prix n'est jugé anormal. */
export function isAbnormalPrice(priceCents: number, medianCents: number | null): boolean {
  return medianCents !== null && priceCents >= ABNORMAL_PRICE_FACTOR * medianCents;
}

/**
 * Variation de prix suspecte (US-09) : écart strictement supérieur à maxPercent % de l'ancien
 * prix, à la hausse comme à la baisse. Calcul en entiers, sans arrondi.
 */
export function isSuspiciousVariation(
  previousCents: number,
  newCents: number,
  maxPercent: number,
): boolean {
  return Math.abs(newCents - previousCents) * 100 > maxPercent * previousCents;
}

/**
 * Contrôle automatique d'un article (US-07, US-08). Tous les motifs de rejet sont relevés, pour que
 * le vendeur corrige son annonce en une fois. Un rejet l'emporte sur la mise en revue : seul
 * un article conforme par ailleurs mérite l'attention d'un modérateur.
 */
export function moderate(article: ArticleSubmittedPayload, medianCents: number | null): Verdict {
  const reasons = REJECTION_RULES.filter(([, applies]) => applies(article)).map(
    ([reason]) => reason,
  );
  if (reasons.length > 0) {
    return { outcome: ModerationOutcome.REJETE, reasons };
  }
  if (isAbnormalPrice(article.price.amountInCents, medianCents)) {
    return { outcome: ModerationOutcome.EN_REVUE, reasons: [FraudReasons.PRIX_ANORMAL] };
  }
  return { outcome: ModerationOutcome.APPROUVE, reasons: [] };
}
