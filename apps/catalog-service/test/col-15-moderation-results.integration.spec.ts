import { type CollectorEvent, createEvent, EventTypes } from '@collector/contracts';
import { CONSUMER_MAX_ATTEMPTS } from '@collector/messaging';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { ArticleStatus } from '../src/articles/article-status';
import { Article } from '../src/articles/article.entity';
import type { Category } from '../src/categories/category.entity';
import {
  MODERATION_RESULTS_DLQ,
  MODERATION_RESULTS_QUEUE,
} from '../src/moderation/moderation-results.consumer';
import { ModerationResultsService } from '../src/moderation/moderation-results.service';
import type { Shop } from '../src/shops/shop.entity';
import { type CatalogDatabase, startCatalogDatabase } from './support/catalog-database';
import { EventBus } from './support/event-bus';
import { eventually } from './support/eventually';
import { SELLER } from './support/identity';
import { Seed } from './support/seed';
import { CONTAINER_TIMEOUT, createTestApp, resetCatalog } from './support/test-app';

const MODERATOR = 'moderateur-1';

/** COL-15 : décisions de moderation-service (article.approved, article.rejected, article.review_required). */
describe('Cycle de modération : décisions reçues par le catalogue', () => {
  let database: CatalogDatabase;
  let bus: EventBus;
  let app: INestApplication;
  let seed: Seed;
  let shop: Shop;
  let category: Category;

  beforeAll(async () => {
    [database, bus] = await Promise.all([startCatalogDatabase(), EventBus.start()]);
    app = await createTestApp({ databaseUrl: database.url, rabbitmqUrl: bus.url });
    await bus.waitForConsumer(MODERATION_RESULTS_QUEUE);
    seed = new Seed(app);
  }, CONTAINER_TIMEOUT);

  afterAll(async () => {
    await app?.close();
    await Promise.all([database?.container.stop(), bus?.stop()]);
  });

  beforeEach(async () => {
    await resetCatalog(app);
    await bus.clear();
    await bus.getAll(MODERATION_RESULTS_DLQ);
    shop = await seed.shop(SELLER['x-user-id'], 'Vinyles rares');
    category = await seed.category('Vinyles');
  });

  afterEach(() => jest.restoreAllMocks());

  const http = () => request(app.getHttpServer());
  const articles = () => app.get(DataSource).getRepository(Article);
  const pending = () => seed.article(shop, category, { status: ArticleStatus.SOUMIS });

  const approve = (articleId: string, correlationId?: string) =>
    createEvent(
      EventTypes.ARTICLE_APPROVED,
      'moderation-service',
      { articleId, moderatorId: MODERATOR },
      correlationId ? { correlationId } : {},
    );
  const reject = (articleId: string, reasons = ['PHOTO_MANQUANTE']) =>
    createEvent(EventTypes.ARTICLE_REJECTED, 'moderation-service', {
      articleId,
      moderatorId: MODERATOR,
      reasons,
    });

  const statusOf = (id: string) => articles().findOneByOrFail({ id });
  const published = (events: CollectorEvent[], articleId: string) =>
    events.filter((e) => e.type === 'article.published' && e.payload.articleId === articleId);
  /** Contenu brut des messages en lettres mortes (retirés de la file), une fois leur nombre atteint. */
  async function deadLetters(expected: number): Promise<string[]> {
    await eventually(
      () => bus.count(MODERATION_RESULTS_DLQ),
      (count) => count === expected,
    );
    return bus.getAll(MODERATION_RESULTS_DLQ);
  }
  const eventIdOf = (content: string) => (JSON.parse(content) as CollectorEvent).eventId;

  it('parcours complet : soumission, approbation, publication de l’article', async () => {
    // Étant donné un article soumis par un vendeur
    const { body } = await http()
      .post('/articles')
      .set(SELLER)
      .send({
        shopId: shop.id,
        categoryId: category.id,
        title: 'Vinyle original de 1969',
        description: 'Pressage original, pochette en très bon état.',
        priceCents: 45_000,
        shippingCents: 1_200,
        photoUrls: ['https://images.collector.test/vinyle.jpg'],
      })
      .expect(201);
    const submitted = await bus.waitFor(
      'article.submitted',
      (e) => e.payload.articleId === body.id,
    );

    // Quand moderation-service l'approuve
    await bus.publish(approve(body.id, submitted.eventId));

    // Alors l'article est publié et visible dans le catalogue public
    const article = await eventually(
      () => statusOf(body.id),
      (a) => a.status === ArticleStatus.PUBLIE,
    );
    expect(article).toMatchObject({
      publishedAt: expect.any(Date),
      moderatedAt: expect.any(Date),
      moderatorId: MODERATOR,
      rejectionReasons: null,
    });
    await http().get(`/articles/${body.id}`).expect(200);

    // Et article.published est émis, corrélé à la soumission
    const event = await bus.waitFor('article.published', (e) => e.payload.articleId === body.id);
    expect(event).toMatchObject({
      source: 'catalog-service',
      correlationId: submitted.eventId,
      payload: {
        articleId: body.id,
        sellerId: SELLER['x-user-id'],
        title: article.title,
        categoryId: article.categoryId,
        price: { amountInCents: article.priceCents, currency: 'EUR' },
        publishedAt: article.publishedAt?.toISOString(),
      },
    });
  });

  it('rejette un article : statut REJETE, motifs conservés, rien n’est publié', async () => {
    const article = await pending();

    await bus.publish(reject(article.id, ['PRIX_INVALIDE', 'PHOTO_MANQUANTE']));

    const rejected = await eventually(
      () => statusOf(article.id),
      (a) => a.status === ArticleStatus.REJETE,
    );
    expect(rejected).toMatchObject({
      publishedAt: null,
      moderatorId: MODERATOR,
      rejectionReasons: ['PRIX_INVALIDE', 'PHOTO_MANQUANTE'],
    });
    await http().get(`/articles/${article.id}`).expect(404);
    expect(published(await bus.settle(), article.id)).toHaveLength(0);
  });

  it('met un article en revue (EN_REVUE), puis applique la décision du modérateur', async () => {
    const article = await pending();

    await bus.publish(
      createEvent(EventTypes.ARTICLE_REVIEW_REQUIRED, 'moderation-service', {
        articleId: article.id,
        reasons: ['PRIX_ANORMAL'],
      }),
    );
    const inReview = await eventually(
      () => statusOf(article.id),
      (a) => a.status === ArticleStatus.EN_REVUE,
    );
    expect(inReview).toMatchObject({ publishedAt: null, moderatedAt: null, moderatorId: null });
    await http().get(`/articles/${article.id}`).expect(404);

    await bus.publish(approve(article.id));
    const approved = await eventually(
      () => statusOf(article.id),
      (a) => a.status === ArticleStatus.PUBLIE,
    );
    expect(approved.moderatorId).toBe(MODERATOR);
  });

  it('traite un message en double une seule fois : un seul article.published', async () => {
    const article = await pending();
    const decision = approve(article.id);

    await bus.publish(decision);
    await bus.publish(decision);

    await bus.waitFor('article.published', (e) => e.payload.articleId === article.id);
    expect(published(await bus.settle(1_500), article.id)).toHaveLength(1);
    expect(await bus.count(MODERATION_RESULTS_DLQ)).toBe(0);
  });

  it('envoie en lettres mortes un message invalide, sans bloquer les suivants', async () => {
    const article = await pending();

    const notUuid = { ...approve(article.id), payload: { articleId: 'pas-un-uuid' } };
    await bus.publishRaw('article.approved', Buffer.from('{pas du json'));
    await bus.publish(notUuid);
    await bus.publish(approve(article.id));

    await eventually(
      () => statusOf(article.id),
      (a) => a.status === ArticleStatus.PUBLIE,
    );
    expect(await deadLetters(2)).toEqual(['{pas du json', JSON.stringify(notUuid)]);
  });

  it('envoie en lettres mortes une décision sur un article inconnu', async () => {
    const decision = approve('7f1d9a52-1111-4222-8333-944455556666');

    await bus.publish(decision);

    const [dead] = await deadLetters(1);
    expect(eventIdOf(dead)).toBe(decision.eventId);
  });

  it('envoie en lettres mortes une décision contraire, sans changer l’article', async () => {
    const article = await seed.article(shop, category, { status: ArticleStatus.PUBLIE });
    const decision = reject(article.id);

    await bus.publish(decision);

    const [dead] = await deadLetters(1);
    expect(eventIdOf(dead)).toBe(decision.eventId);
    expect((await statusOf(article.id)).status).toBe(ArticleStatus.PUBLIE);
  });

  it(
    'remet en file après un échec passager, puis l’envoie en lettres mortes au dernier essai',
    async () => {
      const article = await pending();
      const apply = jest
        .spyOn(app.get(ModerationResultsService), 'apply')
        .mockRejectedValue(new Error('base indisponible'));
      const decision = approve(article.id);

      await bus.publish(decision);

      const [dead] = await deadLetters(1);
      expect(eventIdOf(dead)).toBe(decision.eventId);
      expect(apply).toHaveBeenCalledTimes(CONSUMER_MAX_ATTEMPTS);
      expect((await statusOf(article.id)).status).toBe(ArticleStatus.SOUMIS);
    },
    CONTAINER_TIMEOUT,
  );

  it('réussit au nouvel essai si l’échec était passager', async () => {
    const article = await pending();
    const service = app.get(ModerationResultsService);
    const original = service.apply.bind(service);
    jest
      .spyOn(service, 'apply')
      .mockRejectedValueOnce(new Error('base indisponible'))
      .mockImplementation(original);

    await bus.publish(approve(article.id));

    await eventually(
      () => statusOf(article.id),
      (a) => a.status === ArticleStatus.PUBLIE,
    );
    expect(await bus.count(MODERATION_RESULTS_DLQ)).toBe(0);
  });

  it(
    'reprend la consommation après un redémarrage de RabbitMQ',
    async () => {
      const article = await pending();

      await bus.stopBroker();
      await bus.startBroker();
      await bus.publish(approve(article.id));

      const republished = await eventually(
        () => statusOf(article.id),
        (a) => a.status === ArticleStatus.PUBLIE,
        20_000,
      );
      expect(republished.publishedAt).toEqual(expect.any(Date));
      const event = await bus.waitFor(
        'article.published',
        (e) => e.payload.articleId === article.id,
        20_000,
      );
      expect(event.source).toBe('catalog-service');
    },
    CONTAINER_TIMEOUT,
  );
});
