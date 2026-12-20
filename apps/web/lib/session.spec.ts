// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cookieJar } from '@/test/cookies';
import { fakeAccessToken, TEST_ENV } from '@/test/jwt';

const jar = cookieJar();
vi.mock('next/headers', () => ({ cookies: async () => jar.store }));

const session = await import('./session');
const { COOKIES } = session;

describe('session', () => {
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
    const sealed = await session.seal({ t: 'jeton' }, 60);
    expect(await session.unseal(`${sealed.slice(0, -2)}xx`)).toBeNull();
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
