import {
  MODERATION_ARTICLES_QUEUE,
  NOTIFICATION_PRICE_CHANGES_QUEUE,
  NOTIFICATION_PUBLISHED_ARTICLES_QUEUE,
} from '@collector/contracts';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { Article } from '../../catalog-service/src/articles/article.entity';
import { MODERATION_RESULTS_QUEUE } from '../../catalog-service/src/moderation/moderation-results.consumer';
import { Mailpit } from './support/mailpit';
import { createNotificationApp, type Database, startDatabase } from './support/notification-app';
import {
  ALICE,
  CONTAINER_TIMEOUT,
  createCatalogApp,
  createModerationApp,
  EventBus,
  eventually,
  Seed,
  SELLER,
} from './support/shared';

/** Parcours de bout en bout : catalogue, modération et notifications reliés par RabbitMQ. */
describe('Parcours complet : de la soumission d’un article à la notification', () => {
  let database: Database;
  let bus: EventBus;
  let mailpit: Mailpit;
  let catalog: INestApplication;
  let moderation: INestApplication;
  let notification: INestApplication;
  let shopId: string;
  let categoryId: string;

  beforeAll(async () => {
    [database, bus, mailpit] = await Promise.all([
      startDatabase(),
      EventBus.start(),
      Mailpit.start(),
    ]);
    catalog = await createCatalogApp({ databaseUrl: database.catalogUrl, rabbitmqUrl: bus.url });
    moderation = await createModerationApp(database.moderationUrl, bus.url);
    notification = await createNotificationApp({
      databaseUrl: database.notificationUrl,
      rabbitmqUrl: bus.url,
      smtp: mailpit.smtp,
    });
    await Promise.all(
      [
        MODERATION_ARTICLES_QUEUE.name,
        MODERATION_RESULTS_QUEUE,
        NOTIFICATION_PUBLISHED_ARTICLES_QUEUE.name,
        NOTIFICATION_PRICE_CHANGES_QUEUE.name,
      ].map((queue) => bus.waitForConsumer(queue)),
    );

    const seed = new Seed(catalog);
    shopId = (await seed.shop(SELLER['x-user-id'])).id;
    categoryId = (await seed.category('Cassettes V2000')).id;
    // Étant donné un acheteur abonné à "Cassettes V2000" en app et par email
    await buyer().put(`/interests/${categoryId}`).set(ALICE).expect(204);
    await buyer()
      .patch('/preferences')
      .set(ALICE)
      .send({ newArticle: { inApp: true, email: true } })
      .expect(200);
  }, CONTAINER_TIMEOUT);

  afterAll(async () => {
    await Promise.all([catalog?.close(), moderation?.close(), notification?.close()]);
    await Promise.all([database?.container.stop(), bus?.stop(), mailpit?.stop()]);
  });

  const seller = () => request(catalog.getHttpServer());
  const buyer = () => request(notification.getHttpServer());

  async function submit(overrides: object = {}): Promise<string> {
    const { body } = await seller()
      .post('/articles')
      .set(SELLER)
      .send({
        shopId,
        categoryId,
        title: 'Figurine Star Wars 1978',
        description: 'Pièce complète, en très bon état, vendue avec sa boîte d’origine.',
        priceCents: 12_000,
        shippingCents: 800,
        photoUrls: ['https://images.collector.test/1.jpg'],
        ...overrides,
      })
      .expect(201);
    return body.id;
  }
  const reaches = (id: string, status: string) =>
    eventually(
      () => catalog.get(DataSource).getRepository(Article).findOneByOrFail({ id }),
      (article) => article.status === status,
    );
  const notificationsAbout = async (articleId: string): Promise<{ message: string }[]> => {
    const { body } = await buyer().get('/notifications').set(ALICE).expect(200);
    return body.items.filter((item: { articleId: string }) => item.articleId === articleId);
  };

  it('US-11 Notification après publication', async () => {
    // Quand un article de cette catégorie passe au statut "PUBLIÉ"
    const id = await submit();
    await reaches(id, 'PUBLIE');

    // Alors une notification apparaît dans son espace
    const [notificationReceived] = await eventually(
      () => notificationsAbout(id),
      (items) => items.length === 1,
    );
    expect(notificationReceived.message).toContain('Nouvel article à 120 €');
    // Et un email est envoyé (vérifié dans Mailpit en test)
    await eventually(
      () => mailpit.received(),
      (emails) =>
        emails.some(
          ({ to, subject }) =>
            to[0] === 'alice@collector.test' &&
            subject === 'Nouvel article : Figurine Star Wars 1978',
        ),
    );
  });

  it('US-11 Pas de notification pour un article rejeté', async () => {
    // Quand un article de cette catégorie est rejeté par la modération
    const rejected = await submit({ title: 'Article rejeté', description: 'Trop court' });
    await reaches(rejected, 'REJETE');
    // (un article publié ensuite est notifié : le rejet a bien été traité avant)
    const published = await submit({ title: 'Article suivant' });
    await eventually(
      () => notificationsAbout(published),
      (items) => items.length === 1,
    );

    // Alors aucune notification n'est créée
    expect(await notificationsAbout(rejected)).toEqual([]);
    expect((await mailpit.received()).map(({ subject }) => subject)).not.toContain(
      'Nouvel article : Article rejeté',
    );
  });

  it('US-12 Article suivi dont le prix baisse', async () => {
    // Étant donné un acheteur qui suit l'article "Figurine Star Wars 1978"
    const id = await submit({ priceCents: 12_000 });
    await reaches(id, 'PUBLIE');
    await buyer().put(`/followed-articles/${id}`).set(ALICE).expect(204);

    // Quand le prix passe de 120 € à 95 €
    await seller()
      .patch(`/articles/${id}/price`)
      .set(SELLER)
      .send({ priceCents: 9_500 })
      .expect(200);

    // Alors il reçoit la notification "Prix en baisse : 120 € → 95 €"
    const items = await eventually(
      () => notificationsAbout(id),
      (received) => received.some(({ message }) => message.startsWith('Prix')),
    );
    expect(items.map(({ message }) => message)).toContain('Prix en baisse : 120 € → 95 €');
  });
});
