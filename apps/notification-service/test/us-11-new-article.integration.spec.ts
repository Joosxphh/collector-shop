import { randomUUID } from 'node:crypto';
import {
  createEvent,
  EventTypes,
  NOTIFICATION_PUBLISHED_ARTICLES_QUEUE,
} from '@collector/contracts';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { Email } from '../src/emails/email.entity';
import { Notification } from '../src/notifications/notification.entity';
import { PUBLISHED_ARTICLES_DLQ } from '../src/notifications/published-articles.consumer';
import { Mailpit } from './support/mailpit';
import {
  createNotificationApp,
  type Database,
  resetNotifications,
  startDatabase,
} from './support/notification-app';
import { ADMIN, ALICE, BOB, CONTAINER_TIMEOUT, EventBus, eventually } from './support/shared';

const CASSETTES_V2000 = '5b1f3f0e-0000-4000-8000-000000000001';
const POSTERS = '5b1f3f0e-0000-4000-8000-000000000002';

/**
 * US-11 (COL-19) : Être notifié d'un nouvel article qui m'intéresse. Le parcours avec les
 * services catalogue et modération réels est dans notification-journey.integration.spec.ts.
 */
describe('US-11 : Être notifié d’un nouvel article qui m’intéresse', () => {
  let database: Database;
  let bus: EventBus;
  let mailpit: Mailpit;
  let app: INestApplication;

  beforeAll(async () => {
    [database, bus, mailpit] = await Promise.all([
      startDatabase(),
      EventBus.start(),
      Mailpit.start(),
    ]);
    app = await createNotificationApp({
      databaseUrl: database.notificationUrl,
      rabbitmqUrl: bus.url,
      smtp: mailpit.smtp,
    });
    await bus.waitForConsumer(NOTIFICATION_PUBLISHED_ARTICLES_QUEUE.name);
  }, CONTAINER_TIMEOUT);

  afterAll(async () => {
    await app?.close();
    await Promise.all([database?.container.stop(), bus?.stop(), mailpit?.stop()]);
  });

  beforeEach(async () => {
    await mailpit.reset();
    await resetNotifications(app);
  });

  const http = () => request(app.getHttpServer());
  const emails = () => app.get(DataSource).getRepository(Email).find();

  async function subscribe(
    identity: Record<string, string>,
    channels: { inApp: boolean; email: boolean },
    categoryId = CASSETTES_V2000,
  ): Promise<void> {
    await http().put(`/interests/${categoryId}`).set(identity).expect(204);
    await http().patch('/preferences').set(identity).send({ newArticle: channels }).expect(200);
  }
  const articlePublished = (overrides: object = {}) =>
    createEvent(EventTypes.ARTICLE_PUBLISHED, 'catalog-service', {
      articleId: randomUUID(),
      sellerId: 'vendeur-1',
      title: 'Cassette V2000 vierge',
      categoryId: CASSETTES_V2000,
      price: { amountInCents: 1_500, currency: 'EUR' },
      publishedAt: new Date().toISOString(),
      ...overrides,
    });
  const notificationsOf = async (identity: Record<string, string>, query = '') =>
    (await http().get(`/notifications${query}`).set(identity).expect(200)).body;
  const notified = (identity: Record<string, string>, total = 1) =>
    eventually(
      () => notificationsOf(identity),
      (page) => page.total === total,
    );

  it('US-11 Notification après publication', async () => {
    // Étant donné un acheteur abonné à "Cassettes V2000" en app et par email
    await subscribe(ALICE, { inApp: true, email: true });

    // Quand un article de cette catégorie passe au statut "PUBLIÉ"
    const event = articlePublished();
    await bus.publish(event);

    // Alors une notification apparaît dans son espace
    const { items, unread } = await notified(ALICE);
    expect(unread).toBe(1);
    expect(items).toEqual([
      {
        id: expect.any(String),
        type: 'NOUVEL_ARTICLE',
        articleId: event.payload.articleId,
        articleTitle: 'Cassette V2000 vierge',
        message: 'Nouvel article à 15 € dans une catégorie que vous suivez',
        createdAt: expect.any(String),
        readAt: null,
      },
    ]);

    // Et un email est envoyé (vérifié dans Mailpit en test)
    const received = await eventually(
      () => mailpit.received(),
      (messages) => messages.length === 1,
    );
    expect(received[0]).toMatchObject({
      to: ['alice@collector.test'],
      subject: 'Nouvel article : Cassette V2000 vierge',
    });
    await eventually(emails, ([email]) => email.status === 'ENVOYE');
  });

  describe('canaux et destinataires', () => {
    it('respecte la catégorie et les canaux de chaque acheteur', async () => {
      await subscribe(ALICE, { inApp: false, email: true });
      await subscribe(BOB, { inApp: true, email: false });
      await subscribe(BOB, { inApp: true, email: false }, POSTERS);

      await bus.publish(articlePublished({ categoryId: POSTERS }));
      await bus.publish(articlePublished());

      await notified(BOB, 2);
      const received = await eventually(
        () => mailpit.received(),
        (messages) => messages.length > 0,
      );
      expect(received.map(({ to }) => to)).toEqual([['alice@collector.test']]);
      expect((await notificationsOf(ALICE)).total).toBe(0);
    });

    it('n’annonce pas au vendeur son propre article', async () => {
      await subscribe(ALICE, { inApp: true, email: false });
      await subscribe(BOB, { inApp: true, email: false });

      await bus.publish(articlePublished({ sellerId: ALICE['x-user-id'] }));

      await notified(BOB);
      expect((await notificationsOf(ALICE)).total).toBe(0);
    });
  });

  describe('fiabilité', () => {
    it('traite un message en double une seule fois, même après un nouvel abonnement', async () => {
      await subscribe(ALICE, { inApp: true, email: true });
      const event = articlePublished();
      await Promise.all([bus.publish(event), bus.publish(event)]);
      await notified(ALICE);

      await subscribe(BOB, { inApp: true, email: true });
      await bus.publish(event);
      // Un message suivant, traité : les doublons l'ont donc été aussi.
      await bus.publish(articlePublished());

      await notified(ALICE, 2);
      await notified(BOB, 1);
      expect(await emails()).toHaveLength(3);
    });

    it('envoie un message invalide en lettres mortes, sans bloquer les suivants', async () => {
      await subscribe(ALICE, { inApp: true, email: false });
      const invalid = { ...articlePublished(), payload: { articleId: 'pas-un-uuid' } };
      await bus.publish(invalid);
      await bus.publish(articlePublished());

      await notified(ALICE);
      await eventually(
        () => bus.count(PUBLISHED_ARTICLES_DLQ),
        (count) => count === 1,
      );
      expect(await bus.getAll(PUBLISHED_ARTICLES_DLQ)).toEqual([JSON.stringify(invalid)]);
    });

    it('réessaie un email refusé temporairement, sans retarder la notification', async () => {
      await mailpit.rejectRecipients(451);
      await subscribe(ALICE, { inApp: true, email: true });
      await bus.publish(articlePublished());

      await notified(ALICE);
      await eventually(emails, ([email]) => email?.attempts >= 1);
      expect(await mailpit.received()).toEqual([]);

      await mailpit.rejectRecipients(null);
      const [sent] = await eventually(emails, ([email]) => email.status === 'ENVOYE');
      expect(sent).toMatchObject({ lastError: null, sentAt: expect.any(Date) });
      expect(await mailpit.received()).toEqual([
        expect.objectContaining({ messageId: `${sent.id}@collector.shop` }),
      ]);
    });

    it.each([
      ['dès un refus définitif (550)', 550, 1],
      ['après le dernier essai', 451, 5],
    ])('abandonne un email %s', async (_case, code, attempts) => {
      await mailpit.rejectRecipients(code);
      await subscribe(ALICE, { inApp: true, email: true });
      await bus.publish(articlePublished());

      const [failed] = await eventually(emails, ([email]) => email?.status === 'ECHEC');
      expect(failed).toMatchObject({
        attempts,
        sentAt: null,
        lastError: expect.stringContaining(String(code)),
      });
    });
  });

  describe('espace de l’acheteur', () => {
    /** Notifications d'Alice, de la plus ancienne à la plus récente. */
    async function seed(count: number): Promise<string[]> {
      const rows = Array.from({ length: count }, (_, n) => ({
        id: randomUUID(),
        eventId: randomUUID(),
        userId: ALICE['x-user-id'],
        type: 'NOUVEL_ARTICLE' as const,
        articleId: randomUUID(),
        articleTitle: `Article ${n}`,
        message: 'Nouvel article',
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, n)),
      }));
      await app.get(DataSource).getRepository(Notification).insert(rows);
      return rows.map(({ id }) => id);
    }

    it('liste les plus récentes d’abord, par page', async () => {
      const ids = await seed(3);
      const page = await notificationsOf(ALICE, '?limit=2&page=1');
      expect(page).toMatchObject({ page: 1, limit: 2, total: 3, unread: 3 });
      expect(page.items.map(({ id }: { id: string }) => id)).toEqual([ids[2], ids[1]]);
      const next = await notificationsOf(ALICE, '?limit=2&page=2');
      expect(next.items.map(({ id }: { id: string }) => id)).toEqual([ids[0]]);
    });

    it('marque une notification comme lue, une seule fois', async () => {
      const [id, other] = await seed(2);
      const { body } = await http().patch(`/notifications/${id}/read`).set(ALICE).expect(200);
      expect(body).toMatchObject({ id, readAt: expect.any(String) });

      const again = await http().patch(`/notifications/${id}/read`).set(ALICE).expect(200);
      expect(again.body.readAt).toBe(body.readAt);

      const unread = await notificationsOf(ALICE, '?unread=true');
      expect(unread).toMatchObject({ total: 1, unread: 1, items: [{ id: other }] });
      expect((await notificationsOf(ALICE, '?unread=false')).total).toBe(2);
    });

    it('ne montre ni ne modifie les notifications d’un autre acheteur', async () => {
      const [id] = await seed(1);
      expect(await notificationsOf(BOB)).toMatchObject({ items: [], total: 0, unread: 0 });
      await http().patch(`/notifications/${id}/read`).set(BOB).expect(404);
      expect((await notificationsOf(ALICE)).unread).toBe(1);
    });

    it('contrôle les paramètres (400), le rôle (403) et l’identité (401)', async () => {
      await http().get('/notifications?limit=51').set(ALICE).expect(400);
      await http().get('/notifications?unread=oui').set(ALICE).expect(400);
      await http().patch('/notifications/1/read').set(ALICE).expect(400);
      await http().get('/notifications').set(ADMIN).expect(403);
      await http().get('/notifications').expect(401);
      await http().patch(`/notifications/${randomUUID()}/read`).expect(401);
    });
  });
});
