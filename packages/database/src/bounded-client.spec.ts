import { createServer, type Server, type Socket } from 'node:net';
import { BoundedClient } from './bounded-client';
import { BoundedPool } from './bounded-pool';
import { DatabaseTimeoutError } from './database-unavailable';
import { withDeadline } from './deadline';

const message = (type: string, body: Buffer) => {
  const header = Buffer.alloc(5);
  header.write(type);
  header.writeInt32BE(body.length + 4, 1);
  return Buffer.concat([header, body]);
};
const READY = message('Z', Buffer.from('I'));

/** Faux PostgreSQL : ouvre la connexion après openingMs, puis répond ou non à SELECT 1. */
describe('BoundedClient et BoundedPool', () => {
  let server: Server;
  let pool: BoundedPool;
  let mute: boolean;
  let openingMs: number;
  const sockets = new Set<Socket>();

  beforeEach(async () => {
    sockets.clear();
    mute = false;
    openingMs = 0;
    server = createServer((socket) => {
      sockets.add(socket);
      socket.on('error', () => undefined);
      let started = false;
      socket.on('data', () => {
        if (!started) {
          started = true;
          setTimeout(
            () => socket.write(Buffer.concat([message('R', Buffer.alloc(4)), READY])),
            openingMs,
          );
        } else if (!mute) {
          socket.write(Buffer.concat([message('C', Buffer.from('SELECT 0\0')), READY]));
        }
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as { port: number };
    pool = new BoundedPool({
      host: '127.0.0.1',
      port,
      user: 'u',
      max: 1,
      Client: BoundedClient,
    } as never);
    pool.on('error', () => undefined);
  });

  afterEach(async () => {
    await pool.end();
    sockets.forEach((socket) => socket.destroy());
    await new Promise((resolve) => server.close(resolve));
  });

  it('laisse passer une requête à temps et garde la connexion', async () => {
    await withDeadline(1_000, () => pool.query('SELECT 1'));
    await withDeadline(1_000, () => pool.query('SELECT 1'));
    expect(sockets.size).toBe(1);
  });

  it('interrompt une requête sans réponse et remplace la connexion', async () => {
    await pool.query('SELECT 1');
    mute = true;
    const start = performance.now();
    await expect(withDeadline(100, () => pool.query('SELECT 1'))).rejects.toBeInstanceOf(
      DatabaseTimeoutError,
    );
    expect(performance.now() - start).toBeLessThan(1_000);

    mute = false;
    await pool.query('SELECT 1');
    expect(sockets.size).toBe(2);
  });

  it('fait échouer aussitôt les requêtes suivantes de la même connexion (ROLLBACK)', async () => {
    const client = await pool.connect();
    client.on('error', () => undefined);
    mute = true;
    await expect(withDeadline(50, () => client.query('SELECT 1'))).rejects.toThrow();
    await expect(client.query('ROLLBACK')).rejects.toThrow();
    client.release(true);
  });

  it('attend une connexion lente à s’ouvrir tant qu’il reste du temps', async () => {
    openingMs = 300;
    await withDeadline(1_000, () => pool.query('SELECT 1'));
    expect(sockets.size).toBe(1);
  });

  it('compte l’ouverture dans le temps des requêtes qui suivent', async () => {
    openingMs = 300;
    const start = performance.now();
    await withDeadline(500, async () => {
      const client = await pool.connect();
      client.on('error', () => undefined);
      mute = true;
      await expect(client.query('SELECT 1')).rejects.toBeInstanceOf(DatabaseTimeoutError);
      client.release(true);
    });
    expect(performance.now() - start).toBeLessThan(700);
  });

  it('abandonne l’attente à temps, mais garde la connexion pour la requête suivante', async () => {
    openingMs = 300;
    const start = performance.now();
    await expect(withDeadline(100, () => pool.query('SELECT 1'))).rejects.toBeInstanceOf(
      DatabaseTimeoutError,
    );
    expect(performance.now() - start).toBeLessThan(250);

    await pool.query('SELECT 1');
    expect(sockets.size).toBe(1);
  });

  it('n’ouvre aucune connexion si le temps est déjà écoulé', async () => {
    await expect(withDeadline(0, () => pool.connect())).rejects.toBeInstanceOf(
      DatabaseTimeoutError,
    );
    expect(sockets.size).toBe(0);
  });
});
