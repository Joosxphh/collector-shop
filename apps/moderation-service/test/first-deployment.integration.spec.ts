import { MODERATION_ARTICLES_QUEUE } from '@collector/contracts';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { Article } from '../../catalog-service/src/articles/article.entity';
import { createModerationApp, type Database, startDatabase } from './support/moderation-app';
import {
  CONTAINER_TIMEOUT,
  createCatalogApp,
  EventBus,
  eventually,
  Seed,
  SELLER,
} from './support/shared';

/** Broker neuf : aucune file n'existe avant le démarrage des services. */
describe('Premier déploiement : catalog-service démarre avant moderation-service', () => {
  let database: Database;
  let bus: EventBus;
  let catalog: INestApplication;
  let moderation: INestApplication | undefined;

  beforeAll(async () => {
    [database, bus] = await Promise.all([startDatabase(), EventBus.start()]);
    catalog = await createCatalogApp({ databaseUrl: database.catalogUrl, rabbitmqUrl: bus.url });
  }, CONTAINER_TIMEOUT);

  afterAll(async () => {
    await Promise.all([catalog?.close(), moderation?.close()]);
    await Promise.all([database?.container.stop(), bus?.stop()]);
  });

  it('contrôle un article soumis avant le premier démarrage de moderation-service', async () => {
    // Étant donné un article soumis alors que moderation-service n'a jamais démarré
    const seed = new Seed(catalog);
    const shop = await seed.shop(SELLER['x-user-id']);
    const category = await seed.category('Affiches');
    const { body } = await request(catalog.getHttpServer())
      .post('/articles')
      .set(SELLER)
      .send({
        shopId: shop.id,
        categoryId: category.id,
        title: 'Affiche originale signée',
        description: 'Affiche de concert 1984, signée par le groupe, très bon état.',
        priceCents: 5_000,
        shippingCents: 800,
        photoUrls: ['https://images.collector.test/affiche.jpg'],
      })
      .expect(201);
    await bus.waitFor('article.submitted', (e) => e.payload.articleId === body.id);
    expect(await bus.count(MODERATION_ARTICLES_QUEUE.name)).toBe(1);

    // Quand moderation-service démarre pour la première fois
    moderation = await createModerationApp(database.moderationUrl, bus.url);

    // Alors l'article est contrôlé, puis publié
    const article = await eventually(
      () => catalog.get(DataSource).getRepository(Article).findOneByOrFail({ id: body.id }),
      ({ status }) => status === 'PUBLIE',
    );
    expect(article.publishedAt).toEqual(expect.any(Date));
    expect(await bus.count(MODERATION_ARTICLES_QUEUE.name)).toBe(0);
  });
});
