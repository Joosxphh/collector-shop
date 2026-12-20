/** Adresse email (longueurs bornées : temps d'analyse linéaire). */
const EMAIL = /[^\s@]@(?:[a-z0-9-]{1,63}\.){1,8}[a-z]{2,24}/i;

/**
 * Numéro français au format national : 0X suivi de quatre paires de chiffres, accolées ou
 * toutes séparées de la même façon (06 12 34 56 78, 06.12.34.56.78, 0612345678). Exiger un
 * séparateur constant évite de prendre une date ou une référence pour un numéro.
 */
const NATIONAL_PHONE = /(?<!\d)0[1-9]([\s./-]?)\d{2}(?:\1\d{2}){3}(?!\d)/;

/**
 * Numéro français au format international : +33 ou 0033, (0) facultatif, puis neuf chiffres
 * groupés librement (+33612345678, +33 6 12 34 56 78, 0033 (0)6 12 34 56 78).
 */
const INTERNATIONAL_PHONE =
  /(?:\+|(?<!\d)00)33[\s.-]?(?:\(0\)[\s.-]?)?[1-9](?:[\s./-]?\d){8}(?!\d)/;

/** Vrai si le texte contient un email ou un numéro de téléphone français (US-08). */
export function containsPersonalContact(text: string): boolean {
  // NFKC : espaces insécables, chiffres et @ pleine chasse ramenés à leur forme courante.
  const normalized = text.normalize('NFKC');
  return [EMAIL, NATIONAL_PHONE, INTERNATIONAL_PHONE].some((pattern) => pattern.test(normalized));
}
