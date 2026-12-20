import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { SellerCharter } from '../src/sellers/seller-charter.entity';
import { type CatalogDatabase, startCatalogDatabase } from './support/catalog-database';
import { asUser } from './support/identity';
import { Keycloak } from './support/keycloak';
import { CONTAINER_TIMEOUT, createTestApp, resetCatalog } from './support/test-app';

const PASSWORD = 'Collection-2026!';
const CHARTER = { charterVersion: '2026-12' };

/**
 * US-01 (COL-9) et US-02 (COL-10), avec le realm réel : rôles par défaut, et compte de service
 * de catalog-service limité à l'attribution du rôle vendeur.
 */
describe('US-02 : Devenir vendeur', () => {
  let database: CatalogDatabase;
  let keycloak: Keycloak;
  let app: INestApplication;
  let email: string;
  let n = 0;

  beforeAll(async () => {
    [database, keycloak] = await Promise.all([startCatalogDatabase(), Keycloak.start()]);
    Object.assign(process.env, keycloak.env);
    app = await createTestApp({ databaseUrl: database.url });
  }, CONTAINER_TIMEOUT);

  afterAll(async () => {
    await app?.close();
    for (const name of Object.keys(keycloak?.env ?? {})) {
      delete process.env[name];
    }
    await Promise.all([database?.container.stop(), keycloak?.stop()]);
  });

  beforeEach(async () => {
    await resetCatalog(app);
    n += 1;
    email = `camille.${n}@collector.test`;
    await keycloak.createUser(email, PASSWORD);
  });

  const becomeSeller = (identity: Record<string, string>, body: object = CHARTER) =>
    request(app.getHttpServer()).post('/sellers/me').set(identity).send(body);
  const roleNames = (roles: string[]) =>
    roles.filter((role) => ['acheteur', 'vendeur', 'admin'].includes(role)).sort();

  it('US-01 Inscription : un nouveau compte a le rôle "acheteur"', async () => {
    expect(roleNames((await keycloak.tokenOf(email, PASSWORD)).roles)).toEqual(['acheteur']);
  });

  it('US-02 Activation du rôle vendeur', async () => {
    // Étant donné un utilisateur connecté avec le seul rôle "acheteur"
    const before = await keycloak.tokenOf(email, PASSWORD);
    expect(roleNames(before.roles)).toEqual(['acheteur']);

    // Quand il accepte la charte vendeur particulier
    const { body } = await becomeSeller(asUser(before.sub, 'acheteur')).expect(200);
    expect(body).toEqual({
      charterVersion: '2026-12',
      acceptedAt: expect.any(String),
      roles: expect.arrayContaining(['acheteur', 'vendeur']),
    });

    // Alors il possède les rôles "acheteur" et "vendeur"
    const after = await keycloak.tokenOf(email, PASSWORD);
    expect(roleNames(after.roles)).toEqual(['acheteur', 'vendeur']);
    // Et il conserve son historique d'acheteur : c'est le même compte
    expect(after.sub).toBe(before.sub);
    expect(await app.get(DataSource).getRepository(SellerCharter).find()).toEqual([
      { userId: before.sub, charterVersion: '2026-12', acceptedAt: expect.any(Date) },
    ]);
  });

  describe('compléments', () => {
    it('accepte de nouveau la charte sans changer la date d’acceptation', async () => {
      const { sub } = await keycloak.tokenOf(email, PASSWORD);
      const first = await becomeSeller(asUser(sub, 'acheteur')).expect(200);
      const second = await becomeSeller(asUser(sub, 'acheteur', 'vendeur')).expect(200);
      expect(second.body.acceptedAt).toBe(first.body.acceptedAt);
    });

    it('refuse une autre version de la charte (400) et un compte sans le rôle acheteur (403)', async () => {
      const { sub } = await keycloak.tokenOf(email, PASSWORD);
      const { body } = await becomeSeller(asUser(sub, 'acheteur'), {
        charterVersion: '2020-01',
      }).expect(400);
      expect(JSON.stringify(body.message)).toContain('2026-12');
      await becomeSeller(asUser(sub, 'acheteur'), {}).expect(400);
      await becomeSeller(asUser(sub, 'admin')).expect(403);
      await becomeSeller({}).expect(401);
      expect(roleNames((await keycloak.tokenOf(email, PASSWORD)).roles)).toEqual(['acheteur']);
    });

    it('répond 503 si Keycloak refuse, en gardant l’acceptation pour un nouvel essai', async () => {
      // Identifiant inconnu de Keycloak : son compte de service n'a de toute façon pas le droit
      // de lire les comptes, il ne peut qu'attribuer le rôle.
      const unknown = '00000000-0000-4000-8000-000000000000';
      await becomeSeller(asUser(unknown, 'acheteur')).expect(503);
      expect(
        await app.get(DataSource).getRepository(SellerCharter).countBy({ userId: unknown }),
      ).toBe(1);
    });
  });
});
