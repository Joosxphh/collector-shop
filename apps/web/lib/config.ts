import 'server-only';

/** Configuration du serveur web, lue dans l'environnement (voir .env.example à la racine). */
export interface WebConfig {
  /** Adresse publique de l'application, base des redirections OIDC. */
  appUrl: string;
  /** Gateway (Envoy) : toutes les API passent par elle, avec le jeton de l'utilisateur. */
  gatewayUrl: string;
  /** Émetteur des jetons, tel que le voit le navigateur (claim iss). */
  issuer: string;
  /** Même realm, vu du serveur web ; par défaut, l'émetteur. */
  keycloakInternalUrl: string;
  clientId: string;
  /** Clé de chiffrement des cookies de session. */
  sessionSecret: string;
  secureCookies: boolean;
}

const MIN_SECRET_LENGTH = 32;

export function readConfig(env: Record<string, string | undefined> = process.env): WebConfig {
  const required = (name: string): string => {
    const value = env[name];
    if (!value) {
      throw new Error(`Variable ${name} manquante (voir .env.example)`);
    }
    return value.replace(/\/+$/, '');
  };
  const sessionSecret = required('SESSION_SECRET');
  if (sessionSecret.length < MIN_SECRET_LENGTH) {
    throw new Error(`SESSION_SECRET doit compter au moins ${MIN_SECRET_LENGTH} caractères`);
  }
  const appUrl = required('APP_URL');
  const issuer = required('KEYCLOAK_ISSUER');
  return {
    appUrl,
    gatewayUrl: required('GATEWAY_URL'),
    issuer,
    keycloakInternalUrl: env.KEYCLOAK_INTERNAL_ISSUER?.replace(/\/+$/, '') || issuer,
    clientId: env.KEYCLOAK_CLIENT_ID || 'web',
    sessionSecret,
    secureCookies: appUrl.startsWith('https://'),
  };
}

let cached: WebConfig | undefined;

/** Configuration lue au premier usage (pas au build). */
export function config(): WebConfig {
  cached ??= readConfig();
  return cached;
}
