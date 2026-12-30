import { randomUUID } from 'node:crypto';
import {
  createEvent,
  EventTypes,
  NOTIFICATION_PUBLISHED_ARTICLES_QUEUE,
} from '@collector/contracts';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { Email } from '../../src/emails/email.entity';
import { Notification } from '../../src/notifications/notification.entity';
import { PUBLISHED_ARTICLES_DLQ } from '../../src/notifications/published-articles.consumer';
import { Mailpit } from '../support/mailpit';
import {
  createNotificationApp,
  type Database,
  resetNotifications,
  startDatabase,
} from '../support/notification-app';
import {
  ALICE,
  CONTAINER_TIMEOUT,
  EventBus,
  eventually,
  FaultInjector,
  type FaultyLink,
  INTERNAL_DETAIL,
  record,
  timedFetch,
} from '../support/shared';

const CATEGORY = '5b1f3f0e-0000-4000-8000-000000000001';

/** COL-35 : notification-service quand SMTP, RabbitMQ ou PostgreSQL est en panne. */
describe('Résilience : notification-service', () => {
  let database: Database;
  let bus: EventBus;
  let mailpit: Mailpit;
  let faults: FaultInjector;
  let smtp: FaultyLink;
  let rabbitmq: FaultyLink;
  let postgres: FaultyLink;
  let app: INestApplication;

  beforeAll(async () => {
    [database, bus, mailpit, faults] = await Promise.all([
      startDatabase(),
      EventBus.start(),
      Mailpit.start(),
      FaultInjector.start(),
    ]);
    // L'un après l'autre : Toxiproxy attribue le port libre suivant à chaque création.
    smtp = await faults.link('smtp', mailpit.address);
    rabbitmq = await faults.link('rabbitmq', bus.address);
    postgres = await faults.link('postgres', `${database.container.getIpAddress('bridge')}:5432`);
    app = await createNotificationApp({
      databaseUrl: postgres.through(database.notificationUrl),
      rabbitmqUrl: rabbitmq.through(bus.url),
      smtp: { host: smtp.host, port: smtp.port },
      // Comme en production : la panne est plus courte que la période d'essais.
      emailMaxAttempts: 20,
    });
    await app.listen(0);
    await bus.waitForConsumer(NOTIFICATION_PUBLISHED_ARTICLES_QUEUE.name);
  }, CONTAINER_TIMEOUT);

  afterAll(async () => {
    await app?.close();
    await Promise.all([database?.container.stop(), bus?.stop(), mailpit?.stop(), faults?.stop()]);
  });

  beforeEach(async () => {
    await mailpit.reset();
    await resetNotifications(app);
    const http = () => request(app.getHttpServer());
    await http().put(`/interests/${CATEGORY}`).set(ALICE).expect(204);
    await http()
      .patch('/preferences')
      .set(ALICE)
      .send({ newArticle: { inApp: true, email: true } })
      .expect(200);
  });

  afterEach(async () => {
    await Promise.all([smtp.heal(), rabbitmq.heal(), postgres.heal()]);
    await postgres.dropConnections();
  });

  const articlePublished = () =>
    createEvent(EventTypes.ARTICLE_PUBLISHED, 'catalog-service', {
      articleId: randomUUID(),
      sellerId: 'vendeur-1',
      title: 'Cassette V2000 vierge',
      categoryId: CATEGORY,
      price: { amountInCents: 1_500, currency: 'EUR' },
      publishedAt: new Date().toISOString(),
    });
  const notifications = () => app.get(DataSource).getRepository(Notification).count();
  const emails = () => app.get(DataSource).getRepository(Email).find();

  it.each([
    ['coupé', () => smtp.cut()],
    ['muet', () => smtp.mute()],
  ])(
    'SMTP %s : notifications créées sans attendre, emails envoyés plus tard',
    async (fault, inject) => {
      await inject();

      // Plus de messages que le consommateur n'en prend à la fois (CONSUMER_PREFETCH, 10).
      const start = Date.now();
      for (let n = 0; n < 15; n++) {
        await bus.publish(articlePublished());
      }
      await eventually(notifications, (count) => count === 15, 5_000);
      record('notification-service', `SMTP ${fault} : 15 notifications créées`, {
        ms: Date.now() - start,
      });
      expect(await bus.count(NOTIFICATION_PUBLISHED_ARTICLES_QUEUE.name)).toBe(0);
      expect(await bus.count(PUBLISHED_ARTICLES_DLQ)).toBe(0);

      // Un envoi a échoué, et reste à refaire.
      const waiting = await eventually(emails, (all) => all.some(({ attempts }) => attempts > 0));
      expect(new Set(waiting.map(({ status }) => status))).toEqual(new Set(['EN_ATTENTE']));

      const healed = Date.now();
      await smtp.heal();
      await eventually(emails, (all) => all.every(({ status }) => status === 'ENVOYE'), 30_000);
      record('notification-service', `SMTP ${fault} : 15 emails envoyés après le retour`, {
        ms: Date.now() - healed,
      });
      const received = (await mailpit.received()).map(({ messageId }) => messageId);
      expect(received).toHaveLength(15);
      expect(new Set(received).size).toBe(15);
    },
  );

  it('RabbitMQ lent (2 s) : une notification et un email par article, sans doublon', async () => {
    await rabbitmq.slow(2_000);
    const events = Array.from({ length: 5 }, articlePublished);
    const start = Date.now();
    for (const event of [...events, ...events]) {
      await bus.publish(event);
    }

    await eventually(notifications, (count) => count >= 5, 30_000);
    record('notification-service', 'RabbitMQ lent (2 s) : 5 notifications créées', {
      ms: Date.now() - start,
    });
    await eventually(
      () => bus.count(NOTIFICATION_PUBLISHED_ARTICLES_QUEUE.name),
      (count) => count === 0,
      30_000,
    );
    // Laisse aux doublons déjà livrés le temps d'être traités.
    await bus.settle(5_000);
    expect(await notifications()).toBe(5);
    expect(await emails()).toHaveLength(5);
    expect(await bus.count(PUBLISHED_ARTICLES_DLQ)).toBe(0);
  });

  describe.each([
    ['lent (8 s)', () => postgres.slow(8_000)],
    ['muet', () => postgres.mute()],
  ])('PostgreSQL %s', (fault, inject) => {
    it('GET /notifications répond 503 en moins de 5 s, sans détail interne', async () => {
      await inject();

      const response = await timedFetch(app, '/notifications', { headers: ALICE });

      record('notification-service', `PostgreSQL ${fault} : GET /notifications`, response);
      expect(response.status).toBe(503);
      expect(response.ms).toBeLessThan(5_000);
      expect(response.body).not.toMatch(INTERNAL_DETAIL);
    });

    it('la disponibilité échoue, pas la vie', async () => {
      expect(await timedFetch(app, '/health/ready')).toMatchObject({ status: 200 });
      await inject();

      const ready = await timedFetch(app, '/health/ready');

      record('notification-service', `PostgreSQL ${fault} : GET /health/ready`, ready);
      expect(ready.status).toBe(503);
      expect(ready.ms).toBeLessThan(2_000);
      expect(ready.body).not.toMatch(INTERNAL_DETAIL);
      expect(await timedFetch(app, '/health')).toMatchObject({ status: 200 });
    });
  });
});
