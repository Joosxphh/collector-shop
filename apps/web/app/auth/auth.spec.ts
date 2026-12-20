// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TEST_ENV } from '@/test/jwt';

vi.mock('@/lib/oidc', () => ({
  buildLoginRequest: vi.fn(),
  exchangeCode: vi.fn(),
  buildLogoutUrl: vi.fn(),
}));
vi.mock('@/lib/session', async (original) => ({
  ...(await original<typeof import('@/lib/session')>()),
  clearSession: vi.fn(),
  getIdToken: vi.fn(),
}));
vi.mock('next/navigation', async () => (await import('@/test/next')).navigationMock());
for (const [name, value] of Object.entries(TEST_ENV)) {
  vi.stubEnv(name, value);
}

const oidc = vi.mocked(await import('@/lib/oidc'));
const session = await import('@/lib/session');
const { GET: login } = await import('./login/route');
const { GET: register } = await import('./register/route');
const { GET: callback } = await import('./callback/route');
const { logout } = await import('./actions');

const LOGIN = {
  url: new URL('http://localhost:8180/realms/collector/protocol/openid-connect/auth?x=1'),
  state: 's',
  nonce: 'n',
  codeVerifier: 'v',
};

describe('connexion', () => {
  beforeEach(() => {
    for (const [name, value] of Object.entries(TEST_ENV)) {
      vi.stubEnv(name, value);
    }
    oidc.buildLoginRequest.mockResolvedValue(LOGIN);
  });

  it('redirige vers Keycloak et garde l’échange dans un cookie chiffré', async () => {
    const response = await login(new Request('http://localhost:3000/auth/login?returnTo=/vendeur'));
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe(LOGIN.url.href);
    expect(oidc.buildLoginRequest).toHaveBeenCalledWith(false);
    const cookie = response.cookies.get(session.COOKIES.login);
    expect(cookie).toMatchObject({ httpOnly: true, maxAge: 600 });
    expect(await session.unseal(cookie?.value)).toEqual({
      state: 's',
      nonce: 'n',
      codeVerifier: 'v',
      returnTo: '/vendeur',
    });
  });

  it('US-01 : l’inscription ouvre le formulaire de Keycloak et revient au catalogue', async () => {
    const response = await register(
      new Request('http://localhost:3000/auth/register?returnTo=https://ailleurs.test'),
    );
    expect(oidc.buildLoginRequest).toHaveBeenCalledWith(true);
    expect(await session.unseal(response.cookies.get(session.COOKIES.login)?.value)).toMatchObject({
      returnTo: '/',
    });
  });

  it('échange le code, ouvre la session et revient à la page demandée', async () => {
    oidc.exchangeCode.mockResolvedValue({ accessToken: 'at', refreshToken: 'rt', idToken: 'it' });
    const state = await session.loginCookie({
      state: 's',
      nonce: 'n',
      codeVerifier: 'v',
      returnTo: '/vendeur',
    });
    const request = new NextRequest('http://web:3000/auth/callback?code=c&state=s', {
      headers: { cookie: `${state.name}=${state.value}` },
    });
    const response = await callback(request);
    expect(response.headers.get('location')).toBe('http://localhost:3000/vendeur');
    const [url, checks] = oidc.exchangeCode.mock.calls[0];
    expect(url.href).toBe('http://localhost:3000/auth/callback?code=c&state=s');
    expect(checks).toMatchObject({ state: 's', nonce: 'n', codeVerifier: 'v' });
    expect(await session.unseal(response.cookies.get(session.COOKIES.access)?.value)).toEqual({
      t: 'at',
    });
    expect(response.cookies.get(session.COOKIES.login)?.value).toBe('');
  });

  it('refuse un retour sans échange en cours ou un code invalide', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const response = await callback(new NextRequest('http://localhost:3000/auth/callback?code=c'));
    expect(response.headers.get('location')).toBe('http://localhost:3000/?connexion=echec');
    expect(oidc.exchangeCode).not.toHaveBeenCalled();
    expect(response.cookies.get(session.COOKIES.access)).toBeUndefined();
  });

  it('déconnecte : cookies effacés puis fin de la session Keycloak', async () => {
    vi.mocked(session.getIdToken).mockResolvedValue('it');
    oidc.buildLogoutUrl.mockReturnValue(new URL('http://localhost:8180/logout?id_token_hint=it'));
    await expect(logout()).rejects.toThrow('http://localhost:8180/logout?id_token_hint=it');
    expect(session.clearSession).toHaveBeenCalled();
    expect(oidc.buildLogoutUrl).toHaveBeenCalledWith('it');
  });
});
