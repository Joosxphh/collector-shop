import 'server-only';
import * as client from 'openid-client';
import { config } from './config';
import type { TokenSet } from './tokens';

/**
 * Client OIDC public « web » : Authorization Code avec PKCE S256 (client sans secret).
 *
 * Les adresses sont construites plutôt que découvertes : le navigateur rejoint Keycloak par
 * l'émetteur public, le serveur web par une adresse interne (réseau Docker, cluster).
 */
let cached: client.Configuration | undefined;

export function oidcConfiguration(): client.Configuration {
  if (cached) {
    return cached;
  }
  const { issuer, keycloakInternalUrl, clientId } = config();
  const configuration = new client.Configuration(
    {
      issuer,
      authorization_endpoint: `${issuer}/protocol/openid-connect/auth`,
      end_session_endpoint: `${issuer}/protocol/openid-connect/logout`,
      token_endpoint: `${keycloakInternalUrl}/protocol/openid-connect/token`,
      jwks_uri: `${keycloakInternalUrl}/protocol/openid-connect/certs`,
      code_challenge_methods_supported: ['S256'],
    },
    clientId,
    undefined,
    client.None(),
  );
  if (!keycloakInternalUrl.startsWith('https://') || !issuer.startsWith('https://')) {
    // Keycloak local sans TLS (docker compose, labo) ; en production, les adresses sont en https.
    client.allowInsecureRequests(configuration);
  }
  cached = configuration;
  return configuration;
}

export const callbackUrl = () => `${config().appUrl}/auth/callback`;

export interface LoginRequest {
  url: URL;
  state: string;
  nonce: string;
  codeVerifier: string;
}

/** Adresse de la page de connexion de Keycloak, ou de son formulaire d'inscription. */
export async function buildLoginRequest(register = false): Promise<LoginRequest> {
  const codeVerifier = client.randomPKCECodeVerifier();
  const state = client.randomState();
  const nonce = client.randomNonce();
  const url = client.buildAuthorizationUrl(oidcConfiguration(), {
    redirect_uri: callbackUrl(),
    scope: 'openid profile email',
    code_challenge: await client.calculatePKCECodeChallenge(codeVerifier),
    code_challenge_method: 'S256',
    state,
    nonce,
    ...(register ? { prompt: 'create' } : {}),
  });
  return { url, state, nonce, codeVerifier };
}

const toTokenSet = (response: client.TokenEndpointResponse, previous?: TokenSet): TokenSet => ({
  accessToken: response.access_token,
  refreshToken: response.refresh_token ?? previous?.refreshToken,
  idToken: response.id_token ?? previous?.idToken,
});

export async function exchangeCode(
  currentUrl: URL,
  checks: { state: string; nonce: string; codeVerifier: string },
): Promise<TokenSet> {
  const response = await client.authorizationCodeGrant(oidcConfiguration(), currentUrl, {
    pkceCodeVerifier: checks.codeVerifier,
    expectedState: checks.state,
    expectedNonce: checks.nonce,
    idTokenExpected: true,
  });
  return toTokenSet(response);
}

/** Nouveau jeton d'accès, avec les rôles à jour (après l'activation du rôle vendeur). */
export async function refreshTokens(refreshToken: string, previous?: TokenSet): Promise<TokenSet> {
  const response = await client.refreshTokenGrant(oidcConfiguration(), refreshToken);
  // Keycloak peut ne pas renvoyer de nouveau jeton de renouvellement : l'actuel reste valable.
  return toTokenSet(response, { accessToken: '', ...previous, refreshToken });
}

export function buildLogoutUrl(idToken: string | null): URL {
  return client.buildEndSessionUrl(oidcConfiguration(), {
    post_logout_redirect_uri: `${config().appUrl}/`,
    client_id: config().clientId,
    ...(idToken ? { id_token_hint: idToken } : {}),
  });
}
