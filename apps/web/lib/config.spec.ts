// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { TEST_ENV } from '@/test/jwt';
import { readConfig } from './config';

describe('readConfig', () => {
  it('lit l’environnement, avec le client « web » et l’émetteur comme adresse interne', () => {
    expect(readConfig({ ...TEST_ENV, GATEWAY_URL: 'http://gateway.test/' })).toEqual({
      appUrl: 'http://localhost:3000',
      gatewayUrl: 'http://gateway.test',
      issuer: 'http://localhost:8180/realms/collector',
      keycloakInternalUrl: 'http://localhost:8180/realms/collector',
      clientId: 'web',
      sessionSecret: TEST_ENV.SESSION_SECRET,
      secureCookies: false,
    });
  });

  it('active les cookies Secure en https et accepte une adresse interne de Keycloak', () => {
    const config = readConfig({
      ...TEST_ENV,
      APP_URL: 'https://collector.test',
      KEYCLOAK_INTERNAL_ISSUER: 'http://keycloak:8080/realms/collector',
    });
    expect(config).toMatchObject({
      secureCookies: true,
      keycloakInternalUrl: 'http://keycloak:8080/realms/collector',
    });
  });

  it('refuse une variable manquante ou un secret de session trop court', () => {
    expect(() => readConfig({ ...TEST_ENV, GATEWAY_URL: '' })).toThrow('GATEWAY_URL');
    expect(() => readConfig({ ...TEST_ENV, SESSION_SECRET: 'court' })).toThrow('32');
  });
});
