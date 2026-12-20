import { type NextRequest, NextResponse } from 'next/server';
import { config } from '@/lib/config';
import { exchangeCode } from '@/lib/oidc';
import { COOKIES, cookieOptions, type LoginState, sessionCookies, unseal } from '@/lib/session';

/**
 * Retour de Keycloak : le code est échangé contre les jetons (vérification du state, du nonce
 * et du vérificateur PKCE), qui sont rangés dans les cookies de session.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const { appUrl } = config();
  const login = await unseal<LoginState>(request.cookies.get(COOKIES.login)?.value);
  // Adresse publique : derrière un proxy, request.url peut porter une adresse interne.
  const currentUrl = new URL(`${appUrl}/auth/callback${request.nextUrl.search}`);

  let response: NextResponse;
  try {
    if (!login) {
      throw new Error('Connexion expirée ou commencée dans un autre navigateur');
    }
    const tokens = await exchangeCode(currentUrl, login);
    response = NextResponse.redirect(new URL(login.returnTo, appUrl), 303);
    for (const cookie of await sessionCookies(tokens)) {
      response.cookies.set(cookie.name, cookie.value, cookieOptions(cookie.maxAge));
    }
  } catch (error) {
    console.warn('Connexion refusée :', error instanceof Error ? error.message : error);
    response = NextResponse.redirect(new URL('/?connexion=echec', appUrl), 303);
  }
  response.cookies.delete(COOKIES.login);
  response.headers.set('Cache-Control', 'no-store');
  return response;
}
