/**
 * Politique de sécurité du contenu : scripts autorisés par un nonce propre à chaque requête,
 * photos des annonces en https seulement, aucune intégration dans un cadre.
 */
export function contentSecurityPolicy(options: {
  nonce: string;
  issuerOrigin: string;
  dev: boolean;
  https: boolean;
}): string {
  const { nonce, issuerOrigin, dev, https } = options;
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    // En développement, Next.js insère les styles à chaud dans des balises <style>.
    `style-src 'self'${dev ? " 'unsafe-inline'" : ` 'nonce-${nonce}'`}`,
    "img-src 'self' https: data:",
    "font-src 'self'",
    `connect-src 'self'${dev ? ' ws:' : ''}`,
    "object-src 'none'",
    "base-uri 'self'",
    // Déconnexion sans JavaScript : le formulaire est redirigé vers Keycloak.
    `form-action 'self' ${issuerOrigin}`,
    "frame-ancestors 'none'",
    ...(https ? ['upgrade-insecure-requests'] : []),
  ].join('; ');
}
