/**
 * En-têtes de sécurité de toutes les réponses de l'application, fichiers statiques compris
 * (next.config.ts). La politique de sécurité du contenu, qui porte un nonce propre à chaque
 * page, est posée par proxy.ts ; HSTS l'est par la gateway, qui termine le TLS.
 */
export const SECURITY_HEADERS: ReadonlyArray<{ key: string; value: string }> = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  // Isole la fenêtre des pages d'autres origines ouvertes par elle ou qui l'ouvrent.
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  // Les fichiers de l'application ne sont chargés que par ses propres pages.
  { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
];

/** Règle de next.config.ts : tous les chemins. */
export function securityHeaders(): { source: string; headers: { key: string; value: string }[] }[] {
  return [{ source: '/:path*', headers: [...SECURITY_HEADERS] }];
}
