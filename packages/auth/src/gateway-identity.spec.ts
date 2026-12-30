import {
  parseRolesHeader,
  readGatewayIdentity,
  USER_EMAIL_HEADER,
  USER_ID_HEADER,
  USER_ROLES_HEADER,
} from './gateway-identity';

const b64 = (value: string) => Buffer.from(value).toString('base64');

describe('parseRolesHeader', () => {
  it('décode le format d’Envoy : tableau JSON encodé en base64', () => {
    // Valeur réellement reçue pour le vendeur (relevée dans le labo k3d).
    const header =
      'WyJkZWZhdWx0LXJvbGVzLWNvbGxlY3RvciIsImFjaGV0ZXVyIiwib2ZmbGluZV9hY2Nlc3MiLCJ2ZW5kZXVyIiwidW1hX2F1dGhvcml6YXRpb24iXQ==';

    expect(parseRolesHeader(header)).toEqual([
      'default-roles-collector',
      'acheteur',
      'offline_access',
      'vendeur',
      'uma_authorization',
    ]);
  });

  it('accepte un tableau vide', () => {
    expect(parseRolesHeader(b64('[]'))).toEqual([]);
  });

  it.each([
    ['absent', undefined],
    ['vide', ''],
    ['répété', [b64('["admin"]'), b64('["admin"]')]],
    ['en clair', 'admin'],
    ['liste séparée par des virgules', 'acheteur,admin'],
    ['base64 d’un JSON invalide', b64('[admin')],
    ['base64 valide précédé d’un caractère étranger', `!${b64('["admin"]')}`],
    ['base64 valide suivi d’un caractère étranger', `${b64('["admin"]')}!`],
    ['base64 d’un objet', b64('{"roles":["admin"]}')],
    ['base64 d’une chaîne', b64('"admin"')],
    ['base64 d’un tableau non textuel', b64('[1,true]')],
  ])('renvoie null pour un en-tête %s', (_label, value) => {
    expect(parseRolesHeader(value)).toBeNull();
  });
});

describe('readGatewayIdentity', () => {
  it('reconstitue l’utilisateur', () => {
    expect(
      readGatewayIdentity({ [USER_ID_HEADER]: ' abc ', [USER_ROLES_HEADER]: b64('["admin"]') }),
    ).toEqual({ id: 'abc', roles: ['admin'] });
  });

  const withEmail = (email: string | string[]) =>
    readGatewayIdentity({
      [USER_ID_HEADER]: 'abc',
      [USER_ROLES_HEADER]: b64('["acheteur"]'),
      [USER_EMAIL_HEADER]: email,
    });

  it('ajoute l’adresse email si la gateway la transmet', () => {
    expect(withEmail('alice@collector.test')).toEqual({
      id: 'abc',
      roles: ['acheteur'],
      email: 'alice@collector.test',
    });
  });

  it.each([
    ['vide', ' '],
    ['sans domaine', 'alice@'],
    ['sans arobase', 'alice'],
    ['avec deux arobases', 'a@b@c'],
    ['avec un espace', 'alice @collector.test'],
    ['trop longue', `${'a'.repeat(250)}@b.fr`],
    ['répétée', ['a@b.fr', 'c@d.fr']],
  ])('ignore une adresse %s', (_label, email) => {
    expect(withEmail(email)).toEqual({ id: 'abc', roles: ['acheteur'] });
  });

  it('accepte une adresse de 254 caractères, la longueur maximale (RFC 5321)', () => {
    const email = `${'a'.repeat(249)}@b.fr`;
    expect(email).toHaveLength(254);
    expect(withEmail(email)).toMatchObject({ email });
    expect(withEmail(`a${email}`)).not.toHaveProperty('email');
  });

  it('renvoie null si l’identifiant est vide', () => {
    expect(
      readGatewayIdentity({ [USER_ID_HEADER]: '  ', [USER_ROLES_HEADER]: b64('["admin"]') }),
    ).toBeNull();
  });
});
