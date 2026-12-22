/** Jetons OIDC de l'utilisateur, conservés chiffrés dans des cookies httpOnly. */
export interface TokenSet {
  accessToken: string;
  refreshToken?: string;
  idToken?: string;
}

/** Ce que l'application sait de l'utilisateur connecté, lu dans le jeton d'accès. */
export interface SessionUser {
  id: string;
  name: string;
  email?: string;
  roles: string[];
  /** Expiration du jeton d'accès, en millisecondes. */
  expiresAt: number;
}

interface AccessClaims {
  sub?: string;
  exp?: number;
  name?: string;
  preferred_username?: string;
  email?: string;
  realm_access?: { roles?: unknown };
}

/**
 * Lit le contenu du jeton d'accès sans vérifier sa signature : il a été reçu directement de
 * Keycloak par le serveur, et la gateway le vérifie à chaque appel d'API.
 */
export function decodeAccessToken(accessToken: string): SessionUser | null {
  try {
    const claims = JSON.parse(
      Buffer.from(accessToken.split('.')[1] ?? '', 'base64url').toString('utf8'),
    ) as AccessClaims;
    if (!claims.sub || typeof claims.exp !== 'number') {
      return null;
    }
    const roles = Array.isArray(claims.realm_access?.roles)
      ? claims.realm_access.roles.filter((role): role is string => typeof role === 'string')
      : [];
    return {
      id: claims.sub,
      name: claims.name || claims.preferred_username || claims.email || '',
      email: claims.email,
      roles,
      expiresAt: claims.exp * 1_000,
    };
  } catch {
    return null;
  }
}

export const hasRole = (user: SessionUser | null, role: string): boolean =>
  !!user?.roles.includes(role);

/** Chemin local sûr pour une redirection après connexion (pas de redirection ouverte). */
export function safeReturnTo(value: string | null | undefined): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) {
    return '/';
  }
  return value;
}
