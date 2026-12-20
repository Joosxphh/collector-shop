import { ServiceUnavailableException } from '@nestjs/common';
import { readKeycloakAdminConfig } from './keycloak.config';
import { KeycloakRolesClient } from './keycloak-roles.client';

const CONFIG = {
  url: 'http://keycloak:8080',
  realm: 'collector',
  clientId: 'catalog-service',
  clientSecret: 'secret',
  sellerRoleId: 'role-vendeur',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const TOKEN = { access_token: 'jeton', expires_in: 300 };

describe('KeycloakRolesClient', () => {
  let fetchMock: jest.SpyInstance;

  beforeEach(() => {
    fetchMock = jest.spyOn(global, 'fetch');
  });
  afterEach(() => fetchMock.mockRestore());

  it('obtient un jeton de service puis attribue le rôle vendeur, et seulement lui', async () => {
    fetchMock
      .mockResolvedValueOnce(json(TOKEN))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    await new KeycloakRolesClient(CONFIG).grantSellerRole('user-1');

    const [[tokenUrl, tokenInit], [roleUrl, roleInit]] = fetchMock.mock.calls;
    expect(tokenUrl).toBe('http://keycloak:8080/realms/collector/protocol/openid-connect/token');
    expect(String(tokenInit.body)).toBe(
      'grant_type=client_credentials&client_id=catalog-service&client_secret=secret',
    );
    expect(roleUrl).toBe(
      'http://keycloak:8080/admin/realms/collector/users/user-1/role-mappings/realm',
    );
    expect(roleInit.headers).toMatchObject({ Authorization: 'Bearer jeton' });
    expect(JSON.parse(roleInit.body)).toEqual([{ id: 'role-vendeur', name: 'vendeur' }]);
  });

  it('réutilise le jeton tant qu’il est valide', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.endsWith('/token') ? json(TOKEN) : new Response(null, { status: 204 }),
    );
    const client = new KeycloakRolesClient(CONFIG);
    await client.grantSellerRole('user-1');
    await client.grantSellerRole('user-2');
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/token'))).toHaveLength(1);
  });

  it('redemande un jeton après un refus 401', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.endsWith('/token') ? json(TOKEN) : new Response(null, { status: 401 }),
    );
    const client = new KeycloakRolesClient(CONFIG);
    await expect(client.grantSellerRole('user-1')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    await expect(client.grantSellerRole('user-1')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/token'))).toHaveLength(2);
  });

  it.each([
    [
      'jeton refusé',
      () => fetchMock.mockResolvedValueOnce(json({ error: 'unauthorized_client' }, 401)),
    ],
    ['Keycloak injoignable', () => fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'))],
    [
      'attribution refusée',
      () => fetchMock.mockResolvedValueOnce(json(TOKEN)).mockResolvedValueOnce(json({}, 403)),
    ],
  ])('répond 503 si %s', async (_case, arrange) => {
    arrange();
    await expect(new KeycloakRolesClient(CONFIG).grantSellerRole('user-1')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('répond 503 sans configuration, sans appeler Keycloak', async () => {
    await expect(new KeycloakRolesClient(null).grantSellerRole('user-1')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('readKeycloakAdminConfig', () => {
  const env = {
    KEYCLOAK_URL: 'http://localhost:8180/',
    KEYCLOAK_CATALOG_CLIENT_SECRET: 's',
    KEYCLOAK_SELLER_ROLE_ID: 'r',
  };

  it('lit la configuration, avec le realm et le client par défaut', () => {
    expect(readKeycloakAdminConfig(env)).toEqual({
      url: 'http://localhost:8180',
      realm: 'collector',
      clientId: 'catalog-service',
      clientSecret: 's',
      sellerRoleId: 'r',
    });
  });

  it.each(['KEYCLOAK_URL', 'KEYCLOAK_CATALOG_CLIENT_SECRET', 'KEYCLOAK_SELLER_ROLE_ID'])(
    'renvoie null sans %s',
    (name) => {
      expect(readKeycloakAdminConfig({ ...env, [name]: '' })).toBeNull();
    },
  );
});
