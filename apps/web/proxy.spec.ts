// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeAccessToken, TEST_ENV } from '@/test/jwt';

vi.mock('./lib/oidc', () => ({ refreshTokens: vi.fn() }));
for (const [name, value] of Object.entries(TEST_ENV)) {
  vi.stubEnv(name, value);
}
const { refreshTokens } = vi.mocked(await import('./lib/oidc'));
const { COOKIES, seal, unseal } = await import('./lib/session');
const { proxy } = await import('./proxy');

const sealed = (token: string) => seal({ t: token }, 600);
const request = async (cookies: Record<string, string>) => {
  const header = (
    await Promise.all(
      Object.entries(cookies).map(async ([name, token]) => `${name}=${await sealed(token)}`),
    )
  ).join('; ');
  return new NextRequest('http://localhost:3000/vendeur', { headers: { cookie: header } });
};
const expired = () => fakeAccessToken({ exp: Math.floor(Date.now() / 1000) - 5 });

describe('proxy', () => {
  beforeEach(() => {
    for (const [name, value] of Object.entries(TEST_ENV)) {
      vi.stubEnv(name, value);
    }
  });

  it('ajoute la politique de sécurité avec un nonce propre à la requête', async () => {
    const response = await proxy(await request({}));
    const csp = response.headers.get('Content-Security-Policy') ?? '';
    expect(csp).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
    expect(csp).toContain("form-action 'self' http://localhost:8180");
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(refreshTokens).not.toHaveBeenCalled();
  });

  it('laisse un jeton encore valide', async () => {
    const response = await proxy(await request({ [COOKIES.access]: fakeAccessToken() }));
    expect(response.cookies.getAll()).toEqual([]);
  });

  it('renouvelle un jeton expiré et range les nouveaux jetons', async () => {
    refreshTokens.mockResolvedValue({ accessToken: 'nouveau', refreshToken: 'rt2', idToken: 'it' });
    const response = await proxy(
      await request({ [COOKIES.access]: expired(), [COOKIES.refresh]: 'rt', [COOKIES.id]: 'it' }),
    );
    expect(refreshTokens).toHaveBeenCalledWith('rt', { accessToken: '', idToken: 'it' });
    const cookie = response.cookies.get(COOKIES.access);
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'lax', path: '/' });
    expect(await unseal(cookie?.value)).toEqual({ t: 'nouveau' });
  });

  it('efface la session si le renouvellement est refusé ou impossible', async () => {
    refreshTokens.mockRejectedValue(new Error('invalid_grant'));
    const refused = await proxy(
      await request({ [COOKIES.access]: expired(), [COOKIES.refresh]: 'rt' }),
    );
    expect(refused.cookies.get(COOKIES.access)?.value).toBe('');
    const noRefresh = await proxy(await request({ [COOKIES.access]: expired() }));
    expect(noRefresh.cookies.get(COOKIES.refresh)?.value).toBe('');
  });
});
