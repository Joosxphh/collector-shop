import auth from '../messages/fr/auth.json';
import buyer from '../messages/fr/buyer.json';
import catalog from '../messages/fr/catalog.json';
import common from '../messages/fr/common.json';
import seller from '../messages/fr/seller.json';

/**
 * Textes de l'interface, externalisés par domaine dans messages/fr/*.json. Une autre langue
 * s'ajoute avec un dossier messages/<langue>/ aux mêmes clés.
 */
export const LOCALE = 'fr-FR';

const messages = { auth, buyer, catalog, common, seller };

export type Namespace = keyof typeof messages;
export type MessageKey<N extends Namespace> = keyof (typeof messages)[N] & string;
export type Values = Record<string, string | number>;
export type Translate<N extends Namespace> = (key: MessageKey<N>, values?: Values) => string;

/** Remplace les {variables} du texte ; une variable inconnue reste visible, pour être repérée. */
export function format(template: string, values: Values = {}): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in values ? String(values[name]) : match,
  );
}

export function translator<N extends Namespace>(namespace: N): Translate<N> {
  const dictionary = messages[namespace] as Record<string, string>;
  return (key, values) => format(dictionary[key] ?? key, values);
}

/** Choisit la forme « _one » ou « _other » d'un texte selon le nombre (règles du français). */
export function plural<N extends Namespace>(
  t: Translate<N>,
  key: string,
  count: number,
  values: Values = {},
): string {
  const form = new Intl.PluralRules(LOCALE).select(count) === 'one' ? 'one' : 'other';
  return t(`${key}_${form}` as MessageKey<N>, { count, ...values });
}

const euros = (fractionDigits: number) =>
  new Intl.NumberFormat(LOCALE, {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  });

/** « 120 € », « 95,50 € » : pas de centimes s'ils sont nuls. */
export function formatPrice(cents: number): string {
  return euros(cents % 100 === 0 ? 0 : 2).format(cents / 100);
}

export function formatDate(value: string | Date): string {
  return new Intl.DateTimeFormat(LOCALE, { dateStyle: 'long', timeStyle: 'short' }).format(
    new Date(value),
  );
}
