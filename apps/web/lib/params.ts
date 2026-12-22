const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const isUuid = (value: unknown): value is string =>
  typeof value === 'string' && UUID.test(value);

/** Numéro de page lu dans l'adresse ; 1 si absent ou invalide. */
export function pageParam(value: string | undefined): number {
  const page = Number(value);
  return Number.isInteger(page) && page > 0 ? page : 1;
}

/** Paramètres du catalogue lus dans l'adresse : une valeur invalide est ignorée. */
export function catalogParams(search: { categorie?: string; page?: string }) {
  return {
    categoryId: isUuid(search.categorie) ? search.categorie : undefined,
    page: pageParam(search.page),
  };
}
