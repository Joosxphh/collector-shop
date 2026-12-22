import { randomUUID } from 'node:crypto';

/**
 * Les identifiants sont générés par l'application (UUID v4) : pas d'extension PostgreSQL
 * requise, et l'identifiant est connu avant l'insertion.
 */
export function newId(): string {
  return randomUUID();
}
