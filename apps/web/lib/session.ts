import 'server-only';
import { EncryptJWT, jwtDecrypt } from 'jose';
import { cookies } from 'next/headers';
import { cache } from 'react';
import { config } from './config';
import { decodeAccessToken, type SessionUser, type TokenSet } from './tokens';

/**
 * Session de l'utilisateur : ses jetons, chacun dans un cookie httpOnly chiffré (A256GCM), car
 * les trois ensemble dépassent la taille d'un cookie. Le navigateur ne voit aucun jeton.
 */
export const COOKIES = {
  access: 'cs_at',
  refresh: 'cs_rt',
  id: 'cs_id',
  /** Échange de connexion en cours : state, nonce, vérificateur PKCE, page de retour. */
  login: 'cs_login',
} as const;

/** Durée de vie des cookies de session ; la session Keycloak (10 h) reste la référence. */
const SESSION_MAX_AGE = 10 * 60 * 60;
const LOGIN_MAX_AGE = 10 * 60;

export interface LoginState {
  state: string;
  nonce: string;
  codeVerifier: string;
  returnTo: string;
}

async function key(): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(config().sessionSecret),
  );
  return new Uint8Array(digest);
}

export async function seal(value: object, maxAgeSeconds: number): Promise<string> {
  return new EncryptJWT({ v: value })
    .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
    .setIssuedAt()
    .setExpirationTime(`${maxAgeSeconds}s`)
    .encrypt(await key());
}

/** Contenu d'un cookie chiffré, ou null s'il est absent, altéré ou expiré. */
export async function unseal<T>(value: string | undefined): Promise<T | null> {
  if (!value) {
    return null;
  }
  try {
    const { payload } = await jwtDecrypt(value, await key());
    return (payload.v as T) ?? null;
  } catch {
    return null;
  }
}

export interface CookieToSet {
  name: string;
  value: string;
  maxAge: number;
}

const cookieOptions = (maxAge: number) => ({
  httpOnly: true,
  secure: config().secureCookies,
  sameSite: 'lax' as const,
  path: '/',
  maxAge,
});

export { cookieOptions };

/** Cookies d'une nouvelle session (après connexion ou renouvellement des jetons). */
export async function sessionCookies(tokens: TokenSet): Promise<CookieToSet[]> {
  const entries: [string, string | undefined][] = [
    [COOKIES.access, tokens.accessToken],
    [COOKIES.refresh, tokens.refreshToken],
    [COOKIES.id, tokens.idToken],
  ];
  return Promise.all(
    entries
      .filter((entry): entry is [string, string] => !!entry[1])
      .map(async ([name, token]) => ({
        name,
        value: await seal({ t: token }, SESSION_MAX_AGE),
        maxAge: SESSION_MAX_AGE,
      })),
  );
}

export const loginCookie = async (login: LoginState): Promise<CookieToSet> => ({
  name: COOKIES.login,
  value: await seal(login, LOGIN_MAX_AGE),
  maxAge: LOGIN_MAX_AGE,
});

export async function readToken(value: string | undefined): Promise<string | null> {
  return (await unseal<{ t: string }>(value))?.t ?? null;
}

/** Enregistre une session depuis une action serveur ou un gestionnaire de route. */
export async function storeSession(tokens: TokenSet): Promise<void> {
  const store = await cookies();
  for (const cookie of await sessionCookies(tokens)) {
    store.set(cookie.name, cookie.value, cookieOptions(cookie.maxAge));
  }
}

export async function clearSession(): Promise<void> {
  const store = await cookies();
  for (const name of [COOKIES.access, COOKIES.refresh, COOKIES.id]) {
    store.delete(name);
  }
}

/** Jeton d'accès valide de la requête en cours (renouvelé au besoin par proxy.ts). */
export const getAccessToken = cache(async (): Promise<string | null> => {
  const store = await cookies();
  const token = await readToken(store.get(COOKIES.access)?.value);
  const user = token ? decodeAccessToken(token) : null;
  return user && user.expiresAt > Date.now() ? token : null;
});

export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  const token = await getAccessToken();
  return token ? decodeAccessToken(token) : null;
});

export async function getRefreshToken(): Promise<string | null> {
  const store = await cookies();
  return readToken(store.get(COOKIES.refresh)?.value);
}

export async function getIdToken(): Promise<string | null> {
  const store = await cookies();
  return readToken(store.get(COOKIES.id)?.value);
}
