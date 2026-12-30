import { createServer, type Server, type Socket } from 'node:net';
import { Pool } from 'pg';
import { BoundedClient } from './bounded-client';
import { DatabaseTimeoutError } from './database-unavailable';
import { withDeadline } from './deadline';

const message = (type: string, body: Buffer) => {
  const header = Buffer.alloc(5);
  header.write(type);
  header.writeInt32BE(body.length + 4, 1);
  return Buffer.concat([header, body]);
};
const READY = message('Z', Buffer.from('I'));

/** Faux PostgreSQL : accepte la connexion, puis répond ou non à SELECT 1. */
describe('BoundedClient', () => {
  let server: Server;
  let pool: Pool;
  let mute: boolean;
  const sockets = new Set<Socket>();

  beforeEach(async () => {
    sockets.clear();
    mute = false;
    server = createServer((socket) => {
      sockets.add(socket);
      socket.on('error', () => undefined);
      let started = false;
      socket.on('data', () => {
        if (!started) {
          started = true;
          socket.write(Buffer.concat([message('R', Buffer.alloc(4)), READY]));
        } else if (!mute) {
          socket.write(Buffer.concat([message('C', Buffer.from('SELECT 0\0')), READY]));
        }
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as { port: number };
    pool = new Pool({ host: '127.0.0.1', port, user: 'u', max: 1, Client: BoundedClient } as never);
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
});
