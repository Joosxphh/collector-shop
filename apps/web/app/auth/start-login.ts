import 'server-only';
import { NextResponse } from 'next/server';
import { buildLoginRequest } from '@/lib/oidc';
import { cookieOptions, loginCookie } from '@/lib/session';
import { safeReturnTo } from '@/lib/tokens';

/**
 * Début de connexion : state, nonce et vérificateur PKCE gardés dans un cookie chiffré de
 * courte durée, puis redirection vers Keycloak.
 */
export async function startLogin(request: Request, register: boolean): Promise<NextResponse> {
  const returnTo = safeReturnTo(new URL(request.url).searchParams.get('returnTo'));
  const { url, state, nonce, codeVerifier } = await buildLoginRequest(register);
  const cookie = await loginCookie({ state, nonce, codeVerifier, returnTo });
  const response = NextResponse.redirect(url, 303);
  response.cookies.set(cookie.name, cookie.value, cookieOptions(cookie.maxAge));
  response.headers.set('Cache-Control', 'no-store');
  return response;
}
