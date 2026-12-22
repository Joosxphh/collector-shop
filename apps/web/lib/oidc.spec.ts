// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TEST_ENV } from '@/test/jwt';

for (const [name, value] of Object.entries(TEST_ENV)) {
  vi.stubEnv(name, value);
}
const oidc = await import('./oidc');

describe('client OIDC « web »', () => {
  beforeEach(() => {
    for (const [name, value] of Object.entries(TEST_ENV)) {
      vi.stubEnv(name, value);
    }
  });

  it('demande la connexion avec PKCE S256, state et nonce', async () => {
    const { url, state, nonce, codeVerifier } = await oidc.buildLoginRequest();
    expect(`${url.origin}${url.pathname}`).toBe(
      'http://localhost:8180/realms/collector/protocol/openid-connect/auth',
    );
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: 'web',
      response_type: 'code',
      redirect_uri: 'http://localhost:3000/auth/callback',
      scope: 'openid profile email',
      code_challenge_method: 'S256',
      state,
      nonce,
    });
    expect(url.searchParams.get('code_challenge')).not.toBe(codeVerifier);
    expect(url.searchParams.has('prompt')).toBe(false);
  });

  it('ouvre le formulaire d’inscription de Keycloak (US-01)', async () => {
    const { url } = await oidc.buildLoginRequest(true);
    expect(url.searchParams.get('prompt')).toBe('create');
  });

  it('termine la session Keycloak et revient à l’accueil', () => {
    const url = oidc.buildLogoutUrl('id-token');
    expect(url.pathname).toBe('/realms/collector/protocol/openid-connect/logout');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'web',
      id_token_hint: 'id-token',
      post_logout_redirect_uri: 'http://localhost:3000/',
    });
  });

  it('renouvelle les jetons auprès de l’adresse interne de Keycloak', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ access_token: 'nouveau', token_type: 'Bearer', expires_in: 300 }),
          { headers: { 'Content-Type': 'application/json' } },
        ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const tokens = await oidc.refreshTokens('rt', { accessToken: '', idToken: 'it' });
    expect(tokens).toEqual({ accessToken: 'nouveau', refreshToken: 'rt', idToken: 'it' });
    const [url] = fetchMock.mock.calls[0] as unknown as [URL];
    expect(String(url)).toBe(
      'http://localhost:8180/realms/collector/protocol/openid-connect/token',
    );
  });
});
