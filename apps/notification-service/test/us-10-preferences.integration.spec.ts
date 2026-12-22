import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { Subscriber } from '../src/subscriptions/subscriber.entity';
import {
  createNotificationApp,
  type Database,
  resetNotifications,
  startDatabase,
} from './support/notification-app';
import { ADMIN, ALICE, BOB, CONTAINER_TIMEOUT, NO_EMAIL_BUYER, SELLER } from './support/shared';

const CASSETTES_V2000 = '5b1f3f0e-0000-4000-8000-000000000001';
const POSTERS = '5b1f3f0e-0000-4000-8000-000000000002';

/** US-10 (COL-18) : Paramétrer mes centres d'intérêt et mes notifications (PostgreSQL réel). */
describe('US-10 : Paramétrer mes centres d’intérêt et mes notifications', () => {
  let database: Database;
  let app: INestApplication;

  beforeAll(async () => {
    database = await startDatabase();
    app = await createNotificationApp({ databaseUrl: database.notificationUrl });
  }, CONTAINER_TIMEOUT);

  afterAll(async () => {
    await app?.close();
    await database?.container.stop();
  });

  beforeEach(() => resetNotifications(app));

  const http = () => request(app.getHttpServer());
  const preferencesOf = async (identity: Record<string, string>) =>
    (await http().get('/preferences').set(identity).expect(200)).body;
  const interestsOf = async (identity: Record<string, string>) =>
    (await http().get('/interests').set(identity).expect(200)).body.map(
      (interest: { categoryId: string }) => interest.categoryId,
    );

  it('US-10 Préférences enregistrées', async () => {
    // Étant donné un acheteur connecté
    // Quand il s'abonne à la catégorie "Cassettes V2000" avec les notifications
    // "nouvel article" en app et par email
    await http().put(`/interests/${CASSETTES_V2000}`).set(ALICE).expect(204);
    await http()
      .patch('/preferences')
      .set(ALICE)
      .send({ newArticle: { inApp: true, email: true } })
      .expect(200);

    // Alors ses préférences sont enregistrées
    expect(await interestsOf(ALICE)).toEqual([CASSETTES_V2000]);
    expect((await preferencesOf(ALICE)).newArticle).toEqual({ inApp: true, email: true });

    // Et il peut désactiver l'email sans perdre la notification en app
    const { body } = await http()
      .patch('/preferences')
      .set(ALICE)
      .send({ newArticle: { email: false } })
      .expect(200);
    expect(body.newArticle).toEqual({ inApp: true, email: false });
    expect((await preferencesOf(ALICE)).newArticle).toEqual({ inApp: true, email: false });
    expect(await interestsOf(ALICE)).toEqual([CASSETTES_V2000]);
  });

  describe('compléments', () => {
    it('notifie dans l’application mais pas par email tant que rien n’est réglé', async () => {
      const defaults = {
        newArticle: { inApp: true, email: false },
        priceChange: { inApp: true, email: false },
      };
      expect(await preferencesOf(ALICE)).toEqual(defaults);
      await http().put(`/interests/${POSTERS}`).set(ALICE).expect(204);
      expect(await preferencesOf(ALICE)).toEqual(defaults);
    });

    it('sépare les réglages de chaque type de notification et de chaque acheteur', async () => {
      await http()
        .patch('/preferences')
        .set(ALICE)
        .send({ priceChange: { inApp: false, email: true } })
        .expect(200);

      expect(await preferencesOf(ALICE)).toEqual({
        newArticle: { inApp: true, email: false },
        priceChange: { inApp: false, email: true },
      });
      expect((await preferencesOf(BOB)).priceChange).toEqual({ inApp: true, email: false });
    });

    it('ajoute et retire un centre d’intérêt sans erreur si c’est déjà fait', async () => {
      await http().put(`/interests/${CASSETTES_V2000}`).set(ALICE).expect(204);
      await http().put(`/interests/${CASSETTES_V2000}`).set(ALICE).expect(204);
      await http().put(`/interests/${POSTERS}`).set(ALICE).expect(204);
      await http().put(`/interests/${CASSETTES_V2000}`).set(BOB).expect(204);
      expect(await interestsOf(ALICE)).toEqual([CASSETTES_V2000, POSTERS]);

      await http().delete(`/interests/${CASSETTES_V2000}`).set(ALICE).expect(204);
      await http().delete(`/interests/${CASSETTES_V2000}`).set(ALICE).expect(204);
      expect(await interestsOf(ALICE)).toEqual([POSTERS]);
      expect(await interestsOf(BOB)).toEqual([CASSETTES_V2000]);
    });

    it('met à jour l’adresse email du compte sans modifier les préférences', async () => {
      await http()
        .patch('/preferences')
        .set(ALICE)
        .send({ newArticle: { email: true } });
      await http()
        .put(`/interests/${POSTERS}`)
        .set({ ...ALICE, 'x-user-email': 'alice.nouvelle@collector.test' })
        .expect(204);

      const subscribers = await app.get(DataSource).getRepository(Subscriber).find();
      expect(subscribers).toEqual([
        expect.objectContaining({
          emailAddress: 'alice.nouvelle@collector.test',
          newArticleEmail: true,
        }),
      ]);
    });

    it('refuse l’email pour un compte sans adresse (400)', async () => {
      const { body } = await http()
        .patch('/preferences')
        .set(NO_EMAIL_BUYER)
        .send({ newArticle: { email: true } })
        .expect(400);
      expect(JSON.stringify(body.message)).toContain('adresse email');
      await http()
        .patch('/preferences')
        .set(NO_EMAIL_BUYER)
        .send({ newArticle: { email: false } })
        .expect(200);
    });

    it.each([
      [{ newArticle: { email: 'oui' } }],
      [{ newArticle: { sms: true } }],
      [{ newArticle: [] }],
      [{ autre: {} }],
    ])('refuse le réglage invalide %j (400)', async (preferences) => {
      await http().patch('/preferences').set(ALICE).send(preferences).expect(400);
    });

    it('refuse une catégorie qui n’est pas un UUID (400)', async () => {
      await http().put('/interests/posters').set(ALICE).expect(400);
    });

    it.each(['/preferences', '/interests'])(
      'réserve %s aux acheteurs (403) et exige une identité (401)',
      async (path) => {
        await http().get(path).set(ADMIN).expect(403);
        await http().get(path).expect(401);
        // Un vendeur a aussi le rôle acheteur.
        await http().get(path).set(SELLER).expect(200);
      },
    );
  });
});
