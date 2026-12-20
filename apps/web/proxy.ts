import { type NextRequest, NextResponse } from 'next/server';
import { config as webConfig } from './lib/config';
import { contentSecurityPolicy } from './lib/csp';
import { refreshTokens } from './lib/oidc';
import { COOKIES, type CookieToSet, cookieOptions, readToken, sessionCookies } from './lib/session';
import { decodeAccessToken } from './lib/tokens';

/** Renouvelle le jeton d'accès s'il expire dans moins de 30 s. */
const REFRESH_MARGIN_MS = 30_000;
const SESSION_COOKIES = [COOKIES.access, COOKIES.refresh, COOKIES.id];

type Renewal = { set: CookieToSet[] } | { clear: true } | null;

/** Jetons à renouveler : nouveaux cookies, session à effacer, ou rien à faire. */
async function renewSession(request: NextRequest): Promise<Renewal> {
  const access = await readToken(request.cookies.get(COOKIES.access)?.value);
  const user = access ? decodeAccessToken(access) : null;
  if (user && user.expiresAt - REFRESH_MARGIN_MS > Date.now()) {
    return null;
  }
  const refresh = await readToken(request.cookies.get(COOKIES.refresh)?.value);
  if (!refresh) {
    return access ? { clear: true } : null;
  }
  try {
    const idToken = (await readToken(request.cookies.get(COOKIES.id)?.value)) ?? undefined;
    return {
      set: await sessionCookies(await refreshTokens(refresh, { accessToken: '', idToken })),
    };
  } catch {
    // Session terminée dans Keycloak (déconnexion ailleurs, expiration) : l'utilisateur est
    // de nouveau visiteur.
    return { clear: true };
  }
}

/**
 * Avant chaque page : nonce et en-têtes de sécurité, renouvellement des jetons. Les pages et
 * les actions lisent les cookies de la requête : ils y sont remplacés pour la requête en cours.
 */
export async function proxy(request: NextRequest): Promise<NextResponse> {
  const { issuer, secureCookies } = webConfig();
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const csp = contentSecurityPolicy({
    nonce,
    issuerOrigin: new URL(issuer).origin,
    dev: process.env.NODE_ENV === 'development',
    https: secureCookies,
  });

  const renewal = await renewSession(request);
  if (renewal && 'set' in renewal) {
    for (const cookie of renewal.set) {
      request.cookies.set(cookie.name, cookie.value);
    }
  } else if (renewal) {
    SESSION_COOKIES.forEach((name) => request.cookies.delete(name));
  }

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });

  if (renewal && 'set' in renewal) {
    for (const cookie of renewal.set) {
      response.cookies.set(cookie.name, cookie.value, cookieOptions(cookie.maxAge));
    }
  } else if (renewal) {
    SESSION_COOKIES.forEach((name) => response.cookies.delete(name));
  }
  response.headers.set('Content-Security-Policy', csp);
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  return response;
}

export const config = {
  matcher: [
    // Toutes les pages, sauf les fichiers statiques.
    '/((?!_next/static|_next/image|favicon.ico|robots.txt).*)',
  ],
};
