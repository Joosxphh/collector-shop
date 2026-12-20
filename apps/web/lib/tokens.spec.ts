// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { fakeAccessToken } from '@/test/jwt';
import { decodeAccessToken, hasRole, safeReturnTo } from './tokens';

describe('decodeAccessToken', () => {
  it('lit l’identité, les rôles du realm et l’expiration', () => {
    const user = decodeAccessToken(
      fakeAccessToken({ exp: 2_000_000_000, realm_access: { roles: ['acheteur', 'vendeur', 1] } }),
    );
    expect(user).toEqual({
      id: 'user-1',
      name: 'Camille Collection',
      email: 'camille@collector.test',
      roles: ['acheteur', 'vendeur'],
      expiresAt: 2_000_000_000_000,
    });
  });

  it('se rabat sur l’identifiant de connexion, sans rôles', () => {
    const user = decodeAccessToken(
      fakeAccessToken({ name: undefined, preferred_username: 'camille', realm_access: undefined }),
    );
    expect(user).toMatchObject({ name: 'camille', roles: [] });
  });

  it.each([
    ['pas-un-jeton'],
    [fakeAccessToken({ sub: undefined })],
    [fakeAccessToken({ exp: 'x' })],
  ])('refuse un jeton illisible ou incomplet (%#)', (token) => {
    expect(decodeAccessToken(token)).toBeNull();
  });
});

describe('hasRole', () => {
  it('vérifie un rôle de l’utilisateur connecté', () => {
    const user = decodeAccessToken(fakeAccessToken());
    expect(hasRole(user, 'acheteur')).toBe(true);
    expect(hasRole(user, 'vendeur')).toBe(false);
    expect(hasRole(null, 'acheteur')).toBe(false);
  });
});

describe('safeReturnTo', () => {
  it.each([
    ['/vendeur', '/vendeur'],
    ['/articles/1?x=1', '/articles/1?x=1'],
    [null, '/'],
    ['https://ailleurs.test', '/'],
    ['//ailleurs.test', '/'],
    ['/\\ailleurs.test', '/'],
  ])('%s -> %s', (value, expected) => {
    expect(safeReturnTo(value)).toBe(expected);
  });
});
