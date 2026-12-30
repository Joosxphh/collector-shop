import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Temps laissé à une requête HTTP pour ses accès à PostgreSQL : attente ou ouverture d'une
 * connexion et requêtes SQL confondues. La réponse doit partir en moins de 5 secondes : il reste
 * une seconde de marge pour une machine chargée.
 */
export const REQUEST_DEADLINE_MS = 4_000;

/**
 * Durée de vie d'une ouverture de connexion, que la requête qui l'a demandée l'attende encore ou
 * non. Au-delà, sa place dans le pool est rendue.
 */
export const CONNECT_TIMEOUT_MS = 5_000;

/** Requête SQL hors requête HTTP : consommateurs, relais, migrations. */
export const BACKGROUND_QUERY_TIMEOUT_MS = 30_000;

/** Sonde de disponibilité : moins que son timeoutSeconds (2 s, infra/helm/collector). */
export const READINESS_DEADLINE_MS = 1_000;

const deadlines = new AsyncLocalStorage<number>();

/** Limite le temps passé en base par work, jusqu'à la fin de son traitement asynchrone. */
export function withDeadline<T>(ms: number, work: () => T): T {
  return deadlines.run(performance.now() + ms, work);
}

/** Temps restant pour un accès à la base commencé maintenant ; négatif ou nul s'il est écoulé. */
export function remainingMs(): number {
  const deadline = deadlines.getStore();
  return deadline === undefined ? BACKGROUND_QUERY_TIMEOUT_MS : deadline - performance.now();
}
