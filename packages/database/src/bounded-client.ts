import { Client } from 'pg';
import { DatabaseTimeoutError } from './database-unavailable';
import { CONNECT_TIMEOUT_MS, remainingMs } from './deadline';

/**
 * Client pg dont chaque requête a une limite de temps (withDeadline).
 *
 * Passé ce délai, la connexion est détruite au lieu d'être rendue au pool : la requête en cours
 * et les suivantes (ROLLBACK compris) échouent aussitôt, PostgreSQL annule la transaction, et
 * aucune autre requête n'hérite d'une connexion bloquée. L'option query_timeout de pg ne suffit
 * pas : elle garde la connexion, et le ROLLBACK attendrait à son tour.
 */
export class BoundedClient extends Client {
  /** Avec un callback (pool.query) ou une promesse (TypeORM). */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override query(...args: any[]): any {
    const timer = setTimeout(
      () => this.destroy(new DatabaseTimeoutError()),
      Math.max(0, remainingMs()),
    );
    const callback: unknown = args.at(-1);
    if (typeof callback === 'function') {
      args[args.length - 1] = (...results: unknown[]) => {
        clearTimeout(timer);
        callback(...results);
      };
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result: unknown = (super.query as (...parameters: any[]) => unknown)(...args);
    return result instanceof Promise ? result.finally(() => clearTimeout(timer)) : result;
  }

  private destroy(error: Error): void {
    const { stream } = (this as unknown as { connection: { stream: { destroy(e: Error): void } } })
      .connection;
    stream.destroy(error);
  }
}

/** Options TypeORM à ajouter à la configuration PostgreSQL d'un service. */
export function databaseTimeouts() {
  return { connectTimeoutMS: CONNECT_TIMEOUT_MS, extra: { Client: BoundedClient } };
}
