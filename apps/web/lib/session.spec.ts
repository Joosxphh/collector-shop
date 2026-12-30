// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cookieJar } from '@/test/cookies';
import { fakeAccessToken, TEST_ENV } from '@/test/jwt';

const jar = cookieJar();
vi.mock('next/headers', () => ({ cookies: async () => jar.store }));

const session = await import('./session');
const { COOKIES } = session;

/** Cookie chiffré dont un bit d'une partie (JWE compact, séparé par des points) est inversé. */
function flipBit(sealed: string, part: number): string {
  const parts = sealed.split('.');
  const bytes = Buffer.from(parts[part], 'base64url');
  bytes[bytes.length - 1] ^= 1;
  parts[part] = bytes.toString('base64url');
  return parts.join('.');
}

describe('session', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  beforeEach(() => {
    jar.values.clear();
    for (const [name, value] of Object.entries(TEST_ENV)) {
      vi.stubEnv(name, value);
    }
  });

  it('chiffre chaque jeton dans son cookie httpOnly et le relit', async () => {
    const accessToken = fakeAccessToken();
    await session.storeSession({ accessToken, refreshToken: 'rt', idToken: 'it' });

    expect(jar.store.set).toHaveBeenCalledWith(
      COOKIES.access,
      expect.any(String),
      expect.objectContaining({ httpOnly: true, sameSite: 'lax', secure: false, path: '/' }),
    );
    expect(jar.values.get(COOKIES.access)).not.toContain(accessToken.split('.')[1]);
    expect(await session.getRefreshToken()).toBe('rt');
    expect(await session.getIdToken()).toBe('it');
    expect(await session.getSessionUser()).toMatchObject({ id: 'user-1', roles: ['acheteur'] });
  });

  it('refuse un cookie altéré ou absent', async () => {
    // Vecteur d'initialisation et date fixés : le même cookie à chaque exécution. Avec la graine
    // 127, remplacer la fin du cookie par « xx » ne changeait rien : ses deux derniers caractères
    // ne codent que 8 bits de l'étiquette, retrouvés par hasard une fois sur 256.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-30T00:00:00Z') });
    const random = vi.spyOn(crypto, 'getRandomValues').mockImplementation((array) => {
      new DataView(array!.buffer, array!.byteOffset).setUint32(0, 127);
      return array;
    });
    const sealed = await session.seal({ t: 'jeton' }, 60);
    expect(random).toHaveBeenCalled();
    const tag = Buffer.from(sealed.split('.')[4], 'base64url');
    expect(Buffer.from(`${sealed.slice(0, -2)}xx`.split('.')[4], 'base64url')).toEqual(tag);

    // Un bit inversé dans les octets décodés : le cookie est toujours différent.
    for (const [part, name] of [
      [2, 'vecteur d’initialisation'],
      [3, 'contenu chiffré'],
      [4, 'étiquette d’authentification'],
    ] as const) {
      expect(await session.unseal(flipBit(sealed, part)), name).toBeNull();
    }
    expect(await session.unseal(undefined)).toBeNull();
    expect(await session.unseal<{ t: string }>(sealed)).toEqual({ t: 'jeton' });
  });

  it('ignore un jeton d’accès expiré', async () => {
    jar.values.set(
      COOKIES.access,
      await session.seal({ t: fakeAccessToken({ exp: Math.floor(Date.now() / 1000) - 10 }) }, 60),
    );
    expect(await session.getAccessToken()).toBeNull();
  });

  it('efface la session', async () => {
    await session.storeSession({ accessToken: fakeAccessToken(), refreshToken: 'rt' });
    await session.clearSession();
    expect(jar.values.size).toBe(0);
  });

  it('garde l’échange de connexion dans un cookie de courte durée', async () => {
    const cookie = await session.loginCookie({
      state: 's',
      nonce: 'n',
      codeVerifier: 'v',
      returnTo: '/vendeur',
    });
    expect(cookie).toMatchObject({ name: COOKIES.login, maxAge: 600 });
    expect(await session.unseal(cookie.value)).toMatchObject({ returnTo: '/vendeur' });
  });
});
