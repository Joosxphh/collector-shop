import { randomUUID } from 'node:crypto';
import { createEvent, EventTypes, NOTIFICATION_PRICE_CHANGES_QUEUE } from '@collector/contracts';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PRICE_CHANGES_DLQ } from '../src/notifications/price-changes.consumer';
import { Mailpit } from './support/mailpit';
import {
  createNotificationApp,
  type Database,
  resetNotifications,
  startDatabase,
} from './support/notification-app';
import { ADMIN, ALICE, BOB, CONTAINER_TIMEOUT, EventBus, eventually } from './support/shared';

/** US-12 (COL-20) : Être notifié d'une baisse de prix. */
describe('US-12 : Être notifié d’une baisse de prix', () => {
  let database: Database;
  let bus: EventBus;
  let mailpit: Mailpit;
  let app: INestApplication;
  let articleId: string;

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
    await bus.waitForConsumer(NOTIFICATION_PRICE_CHANGES_QUEUE.name);
  }, CONTAINER_TIMEOUT);

  afterAll(async () => {
    await app?.close();
    await Promise.all([database?.container.stop(), bus?.stop(), mailpit?.stop()]);
  });

  beforeEach(async () => {
    await mailpit.reset();
    await resetNotifications(app);
    articleId = randomUUID();
  });

  const http = () => request(app.getHttpServer());
  const follow = (identity: Record<string, string>, id = articleId) =>
    http().put(`/followed-articles/${id}`).set(identity).expect(204);
  const followedBy = async (identity: Record<string, string>) =>
    (await http().get('/followed-articles').set(identity).expect(200)).body.map(
      (followed: { articleId: string }) => followed.articleId,
    );
  const messagesOf = async (identity: Record<string, string>): Promise<string[]> =>
    (await http().get('/notifications').set(identity).expect(200)).body.items.map(
      ({ message }: { message: string }) => message,
    );
  const notified = (identity: Record<string, string>, count = 1) =>
    eventually(
      () => messagesOf(identity),
      (messages) => messages.length === count,
    );
  const priceChanged = (previousCents: number, newCents: number, overrides: object = {}) =>
    createEvent(EventTypes.ARTICLE_PRICE_CHANGED, 'catalog-service', {
      articleId,
      sellerId: 'vendeur-1',
      title: 'Figurine Star Wars 1978',
      previousPrice: { amountInCents: previousCents, currency: 'EUR' },
      newPrice: { amountInCents: newCents, currency: 'EUR' },
      ...overrides,
    });

  it('US-12 Article suivi dont le prix baisse', async () => {
    // Étant donné un acheteur qui suit l'article "Figurine Star Wars 1978"
    await follow(ALICE);

    // Quand le prix passe de 120 € à 95 €
    await bus.publish(priceChanged(12_000, 9_500));

    // Alors il reçoit la notification "Prix en baisse : 120 € → 95 €"
    expect(await notified(ALICE)).toEqual(['Prix en baisse : 120 € → 95 €']);
  });

  describe('compléments', () => {
    it('annonce aussi une hausse, et envoie un email si l’acheteur l’a choisi', async () => {
      await follow(ALICE);
      await http()
        .patch('/preferences')
        .set(ALICE)
        .send({ priceChange: { inApp: true, email: true } })
        .expect(200);

      await bus.publish(priceChanged(9_500, 12_000));

      expect(await notified(ALICE)).toEqual(['Prix en hausse : 95 € → 120 €']);
      const received = await eventually(
        () => mailpit.received(),
        (messages) => messages.length === 1,
      );
      expect(received[0]).toMatchObject({
        to: ['alice@collector.test'],
        subject: 'Changement de prix : Figurine Star Wars 1978',
      });
    });

    it('ne prévient que ceux qui suivent encore l’article, sauf son vendeur', async () => {
      await follow(ALICE);
      await follow(BOB);
      await http().delete(`/followed-articles/${articleId}`).set(BOB).expect(204);
      await follow(BOB, randomUUID());

      await bus.publish(priceChanged(12_000, 9_500, { sellerId: ALICE['x-user-id'] }));
      await bus.publish(priceChanged(9_500, 9_000));

      expect(await notified(ALICE)).toEqual(['Prix en baisse : 95 € → 90 €']);
      expect(await messagesOf(BOB)).toEqual([]);
    });

    it('traite un message en double une seule fois et écarte un message invalide', async () => {
      await follow(ALICE);
      const event = priceChanged(12_000, 9_500);
      const invalid = priceChanged(12_000, 0);
      for (const message of [event, event, invalid, priceChanged(9_500, 9_000)]) {
        await bus.publish(message);
      }

      await notified(ALICE, 2);
      await eventually(
        () => bus.count(PRICE_CHANGES_DLQ),
        (count) => count === 1,
      );
      expect(await bus.getAll(PRICE_CHANGES_DLQ)).toEqual([JSON.stringify(invalid)]);
      expect(await messagesOf(ALICE)).toHaveLength(2);
    });

    it('suit un article une seule fois, et seulement pour soi', async () => {
      await follow(ALICE);
      await follow(ALICE);
      expect(await followedBy(ALICE)).toEqual([articleId]);
      expect(await followedBy(BOB)).toEqual([]);
    });

    it('contrôle l’identifiant (400), le rôle (403) et l’identité (401)', async () => {
      await http().put('/followed-articles/1').set(ALICE).expect(400);
      await http().put(`/followed-articles/${articleId}`).set(ADMIN).expect(403);
      await http().get('/followed-articles').expect(401);
    });
  });
});
