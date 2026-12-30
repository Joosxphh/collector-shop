/** Adresse email (longueurs bornées : temps d'analyse linéaire). */
const EMAIL = /[^\s@]@(?:[a-z0-9-]{1,63}\.){1,8}[a-z]{2,24}/i;

/**
 * Numéro français au format national, 0X suivi de quatre paires de chiffres, toutes séparées par
 * une barre oblique ou un même blanc, saut de ligne compris (06/12/34/56/78).
 */
const NATIONAL_PHONE = /(?<!\d)0[1-9]([\s/])\d{2}(?:\1\d{2}){3}(?!\d)/;

/**
 * Même numéro, sans séparateur ou avec des espaces, points et tirets, mélangés ou non
 * (0612345678, 06 12 34 56 78, 06 12.34-5678). Ni barre oblique ni saut de ligne ici :
 * une date (06/12/1984 60 x 80 cm) serait prise pour un numéro. Une date écrite avec des
 * points, des tirets ou des espaces et suivie de deux chiffres reste ambiguë : elle est rejetée.
 */
const MIXED_NATIONAL_PHONE = /(?<!\d)0[1-9](?:[ .-]?\d{2}){4}(?!\d)/;

/**
 * Numéro français au format international : +33 ou 0033, (0) facultatif, puis neuf chiffres
 * groupés librement (+33612345678, +33 6 12 34 56 78, 0033 (0)6 12 34 56 78).
 */
const INTERNATIONAL_PHONE =
  /(?:\+|(?<!\d)00)33[\s.-]?(?:\(0\)[\s.-]?)?[1-9](?:[\s./-]?\d){8}(?!\d)/;

const PATTERNS = [EMAIL, NATIONAL_PHONE, MIXED_NATIONAL_PHONE, INTERNATIONAL_PHONE];

/** Caractères non ASCII autres que des chiffres décimaux : accents combinants, exposants, ①… */
const SYMBOL = /[^\p{ASCII}\p{Nd}]/gu;

/** Accent combinant, ou symbole que NFKC transforme en chiffres (² -> 2, ㋀ -> 1月). */
const isAmbiguous = (symbol: string) =>
  /\p{M}/u.test(symbol) || /\d/.test(symbol.normalize('NFKC'));

/**
 * Lectures d'un texte où chercher des coordonnées. NFKC ramène espaces insécables, chiffres et
 * @ pleine chasse à leur forme courante, mais il peut aussi altérer une coordonnée au contact
 * du texte voisin : m²0612345678 devient m20612345678, et un accent combinant se fond dans la
 * fin d'un domaine (fr -> fŕ).
 */
function readings(text: string): string[] {
  return [
    // Accents combinants retirés : domaines intacts, chiffres écrits avec des symboles (⓪⑥…).
    text.replace(/\p{M}/gu, ''),
    // Symboles ambigus remplacés par une espace : numéros séparés des chiffres voisins.
    text.replace(SYMBOL, (symbol) => (isAmbiguous(symbol) ? ' ' : symbol)),
  ].map((reading) => reading.normalize('NFKC'));
}

/** Vrai si le texte contient un email ou un numéro de téléphone français (US-08). */
export function containsPersonalContact(text: string): boolean {
  return readings(text).some((reading) => PATTERNS.some((pattern) => pattern.test(reading)));
}
