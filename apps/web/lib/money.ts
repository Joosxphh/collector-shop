/** Prix maximal accepté par le catalogue : 1 000 000 €. */
export const MAX_PRICE_CENTS = 100_000_000;

/**
 * Montant saisi en euros (« 95 », « 95,50 », « 1 250.5 ») converti en centimes, sans calcul
 * en virgule flottante. Renvoie null si la saisie n'est pas un montant valide.
 */
export function parseEuros(input: string): number | null {
  const text = input.replace(/[\s\u00a0\u202f€]/g, '').replace(',', '.');
  const match = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) {
    return null;
  }
  const cents = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return cents <= MAX_PRICE_CENTS ? cents : null;
}

/** Centimes en saisie modifiable : « 95,5 » -> « 95,50 », « 120 » sans décimales. */
export function centsToInput(cents: number): string {
  const euros = Math.floor(cents / 100);
  const rest = cents % 100;
  return rest === 0 ? String(euros) : `${euros},${String(rest).padStart(2, '0')}`;
}
