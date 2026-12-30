import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Temps laissé à une requête HTTP pour ses accès à PostgreSQL, toutes requêtes SQL comprises.
 * Avec CONNECT_TIMEOUT_MS, attente la plus longue d'une connexion commencée juste avant la
 * limite, la réponse part en moins de 5 secondes.
 */
export const REQUEST_DEADLINE_MS = 3_000;

/** Ouverture d'une connexion, ou attente d'une connexion libre du pool. */
export const CONNECT_TIMEOUT_MS = 1_500;

/** Requête SQL hors requête HTTP : consommateurs, relais, migrations. */
export const BACKGROUND_QUERY_TIMEOUT_MS = 30_000;

/** Sonde de disponibilité : moins que son timeoutSeconds (2 s, infra/helm/collector). */
export const READINESS_DEADLINE_MS = 1_000;

const deadlines = new AsyncLocalStorage<number>();

/** Limite le temps passé en base par work, jusqu'à la fin de son traitement asynchrone. */
export function withDeadline<T>(ms: number, work: () => T): T {
  return deadlines.run(performance.now() + ms, work);
}

/** Temps restant pour une requête SQL émise maintenant ; négatif ou nul s'il est écoulé. */
export function remainingMs(): number {
  const deadline = deadlines.getStore();
  return deadline === undefined ? BACKGROUND_QUERY_TIMEOUT_MS : deadline - performance.now();
}
