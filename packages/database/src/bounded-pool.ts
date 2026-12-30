import { AsyncResource } from 'node:async_hooks';
import * as pg from 'pg';
import { BoundedClient } from './bounded-client';
import { DatabaseTimeoutError } from './database-unavailable';
import { CONNECT_TIMEOUT_MS, remainingMs } from './deadline';

type ConnectCallback = (
  error: Error | undefined,
  client: pg.PoolClient | undefined,
  release: (error?: Error | boolean) => void,
) => void;

/**
 * Pool pg dont l'attente d'une connexion, libre ou à ouvrir, est prise sur le temps restant de
 * la requête HTTP (withDeadline), comme les requêtes SQL qui suivent.
 *
 * Quand ce temps est écoulé, seul l'appelant abandonne : l'ouverture continue, et la connexion
 * obtenue sert aux requêtes suivantes. Sinon, une base lente à ouvrir ses connexions
 * échouerait indéfiniment, chaque requête recommençant l'ouverture à zéro.
 */
export class BoundedPool extends pg.Pool {
  override connect(): Promise<pg.PoolClient>;
  override connect(callback: ConnectCallback): void;
  override connect(callback?: ConnectCallback): Promise<pg.PoolClient> | void {
    if (!callback) {
      return new Promise((resolve, reject) => {
        this.connect((error, client) => (client ? resolve(client) : reject(error as Error)));
      });
    }
    const abandon = () => callback(new DatabaseTimeoutError(), undefined, () => undefined);
    const limit = remainingMs();
    if (limit <= 0) {
      process.nextTick(abandon);
      return;
    }
    let abandoned = false;
    const timer = setTimeout(() => {
      abandoned = true;
      abandon();
    }, limit);
    // Le pool appelle ce callback depuis la requête qui a ouvert ou rendu la connexion : bind
    // rétablit le contexte de l'appelant, donc sa limite de temps et non celle de l'autre.
    super.connect(
      AsyncResource.bind((...[error, client, release]: Parameters<ConnectCallback>) => {
        clearTimeout(timer);
        if (!abandoned) {
          callback(error, client, release);
        } else if (client) {
          release();
        }
      }),
    );
  }
}

/** Options TypeORM à ajouter à la configuration PostgreSQL d'un service. */
export function databaseTimeouts() {
  return {
    driver: Object.create(pg, { Pool: { value: BoundedPool } }) as typeof pg,
    connectTimeoutMS: CONNECT_TIMEOUT_MS,
    extra: { Client: BoundedClient },
  };
}
