/** Jeton d'accès factice (non signé) au format de Keycloak, pour les tests. */
export function fakeAccessToken(claims: Record<string, unknown> = {}): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return [
    encode({ alg: 'RS256', typ: 'JWT' }),
    encode({
      sub: 'user-1',
      exp: Math.floor(Date.now() / 1000) + 300,
      name: 'Camille Collection',
      email: 'camille@collector.test',
      realm_access: { roles: ['acheteur'] },
      ...claims,
    }),
    'signature',
  ].join('.');
}

export const TEST_ENV = {
  APP_URL: 'http://localhost:3000',
  GATEWAY_URL: 'http://gateway.test',
  KEYCLOAK_ISSUER: 'http://localhost:8180/realms/collector',
  SESSION_SECRET: 'secret-de-test-de-session-assez-long-0123456789',
};
