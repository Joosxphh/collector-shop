/**
 * Identité de l'utilisateur transmise par Envoy Gateway.
 *
 * La SecurityPolicy de la gateway valide le JWT Keycloak puis recopie des claims en
 * en-têtes (claimToHeaders) ; Envoy écrase tout en-tête de même nom envoyé par le client.
 * Voir infra/k8s/lab/securitypolicy-*.yaml.
 */

/** Claim `sub` du jeton. */
export const USER_ID_HEADER = 'x-user-id';

/**
 * Claim `realm_access.roles` du jeton. Envoy transmet un claim de type tableau sous la
 * forme d'un JSON encodé en base64 : `["acheteur","vendeur"]` -> `WyJhY2hldGV1ciIs...`.
 */
export const USER_ROLES_HEADER = 'x-user-roles';

/** Claim `email` du jeton, transmis seulement aux services qui en ont besoin (notifications). */
export const USER_EMAIL_HEADER = 'x-user-email';

export const ROLES = ['acheteur', 'vendeur', 'admin'] as const;
export type Role = (typeof ROLES)[number];

export interface AuthenticatedUser {
  id: string;
  /** Tous les rôles de realm du jeton, y compris ceux ajoutés par défaut par Keycloak. */
  roles: string[];
  /** Adresse du compte, si la route de la gateway la transmet. */
  email?: string;
}

type HeaderValue = string | string[] | undefined;

function single(value: HeaderValue): string | undefined {
  // Un en-tête répété est suspect : on le refuse plutôt que de choisir une valeur.
  if (Array.isArray(value)) {
    return undefined;
  }
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

/**
 * Décode la valeur de `x-user-roles` (JSON base64). Renvoie `null` si l'en-tête est
 * absent ou mal formé : il ne provient alors pas de la gateway.
 */
export function parseRolesHeader(value: HeaderValue): string[] | null {
  const raw = single(value);
  if (raw === undefined || !/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) {
    return null;
  }
  try {
    const decoded: unknown = JSON.parse(Buffer.from(raw, 'base64').toString('utf8'));
    if (Array.isArray(decoded) && decoded.every((role) => typeof role === 'string')) {
      return decoded;
    }
  } catch {
    // JSON invalide : traité comme un en-tête absent.
  }
  return null;
}

/** Contrôle de forme seulement : l'adresse vient de Keycloak. 254 caractères au plus (RFC 5321). */
function isEmail(value: string): boolean {
  const [local, domain, ...rest] = value.split('@');
  return value.length <= 254 && !/\s/.test(value) && rest.length === 0 && !!local && !!domain;
}

/** Reconstitue l'utilisateur à partir des en-têtes, ou `null` s'ils manquent ou sont invalides. */
export function readGatewayIdentity(
  headers: Record<string, HeaderValue>,
): AuthenticatedUser | null {
  const id = single(headers[USER_ID_HEADER]);
  const roles = parseRolesHeader(headers[USER_ROLES_HEADER]);
  if (id === undefined || roles === null) {
    return null;
  }
  const email = single(headers[USER_EMAIL_HEADER]);
  return { id, roles, ...(email && isEmail(email) ? { email } : {}) };
}
