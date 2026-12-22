export interface KeycloakAdminConfig {
  /** Adresse de Keycloak vue du service, par exemple http://localhost:8180. */
  url: string;
  realm: string;
  clientId: string;
  clientSecret: string;
  /** Identifiant du rôle vendeur : le client de service n'a pas le droit de le lire. */
  sellerRoleId: string;
}

/**
 * Accès au client de service Keycloak (US-02), lu dans l'environnement. Renvoie null s'il
 * n'est pas configuré : l'activation du rôle vendeur répond alors 503.
 */
export function readKeycloakAdminConfig(
  env: NodeJS.ProcessEnv = process.env,
): KeycloakAdminConfig | null {
  const url = env.KEYCLOAK_URL;
  const clientSecret = env.KEYCLOAK_CATALOG_CLIENT_SECRET;
  const sellerRoleId = env.KEYCLOAK_SELLER_ROLE_ID;
  if (!url || !clientSecret || !sellerRoleId) {
    return null;
  }
  return {
    url: url.replace(/\/+$/, ''),
    realm: env.KEYCLOAK_REALM || 'collector',
    clientId: env.KEYCLOAK_CATALOG_CLIENT_ID || 'catalog-service',
    clientSecret,
    sellerRoleId,
  };
}
