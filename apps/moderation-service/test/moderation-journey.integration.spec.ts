import {
  EventTypes,
  MODERATION_ARTICLES_QUEUE,
  MODERATION_PRICE_CHANGES_QUEUE,
} from '@collector/contracts';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { Article } from '../../catalog-service/src/articles/article.entity';
import { PriceHistory } from '../../catalog-service/src/articles/price-history.entity';
import { MODERATION_RESULTS_QUEUE } from '../../catalog-service/src/moderation/moderation-results.consumer';
import { FraudAlert } from '../src/moderation/fraud-alert.entity';
import { ObservedPrice } from '../src/moderation/observed-price.entity';
import { PriceChange } from '../src/moderation/price-change.entity';
import {
  createModerationApp,
  type Database,
  resetModeration,
  startDatabase,
} from './support/moderation-app';
import {
  CONTAINER_TIMEOUT,
  createCatalogApp,
  EventBus,
  eventually,
  resetCatalog,
  Seed,
  SELLER,
} from './support/shared';

/** Parcours complet : catalog-service et moderation-service reliés par RabbitMQ. */
describe('Parcours complet : soumission, modération, publication', () => {
  let database: Database;
  let bus: EventBus;
  let catalog: INestApplication;
  let moderation: INestApplication;
  let shopId: string;
  let categoryId: string;

  beforeAll(async () => {
    [database, bus] = await Promise.all([startDatabase(), EventBus.start()]);
    catalog = await createCatalogApp({ databaseUrl: database.catalogUrl, rabbitmqUrl: bus.url });
    moderation = await createModerationApp(database.moderationUrl, bus.url);
    await Promise.all([
      bus.waitForConsumer(MODERATION_ARTICLES_QUEUE.name),
      bus.waitForConsumer(MODERATION_RESULTS_QUEUE),
      bus.waitForConsumer(MODERATION_PRICE_CHANGES_QUEUE.name),
    ]);
  }, CONTAINER_TIMEOUT);

  afterAll(async () => {
    await Promise.all([catalog?.close(), moderation?.close()]);
    await Promise.all([database?.container.stop(), bus?.stop()]);
  });

  beforeEach(async () => {
    await Promise.all([resetCatalog(catalog), resetModeration(moderation)]);
    await bus.clear();
    const seed = new Seed(catalog);
    shopId = (await seed.shop(SELLER['x-user-id'])).id;
    categoryId = (await seed.category('Affiches')).id;
  });

  const http = () => request(catalog.getHttpServer());

  /** Soumission par l'API du catalogue ; renvoie l'identifiant de l'article. */
  async function submit(overrides: object = {}): Promise<string> {
    const { body } = await http()
      .post('/articles')
      .set(SELLER)
      .send({
        shopId,
        categoryId,
        title: 'Affiche originale signée',
        description: 'Affiche de concert 1984, signée par le groupe, très bon état.',
        priceCents: 5_000,
        shippingCents: 800,
        photoUrls: ['https://images.collector.test/affiche.jpg'],
        ...overrides,
      })
      .expect(201);
    expect(body.status).toBe('SOUMIS');
    return body.id;
  }

  /** Article du catalogue une fois le statut atteint. */
  const reaches = (id: string, status: string, timeoutMs?: number) =>
    eventually(
      () => catalog.get(DataSource).getRepository(Article).findOneByOrFail({ id }),
      (article) => article.status === status,
      timeoutMs,
    );

  it('US-07 Article conforme publié automatiquement', async () => {
    // Étant donné un article au statut "SOUMIS" qui respecte toutes les règles
    const id = await submit();

    // Alors catalog-service passe l'article au statut "PUBLIÉ" en moins de 5 secondes
    await reaches(id, 'PUBLIE', 5_000);
    const { body } = await http().get(`/articles/${id}`).expect(200);
    expect(body.id).toBe(id);

    // Et la chaîne d'événements est complète, corrélée à la soumission
    const published = await bus.waitFor(EventTypes.ARTICLE_PUBLISHED);
    const chain = await bus.drain();
    expect(chain.map((e) => e.type)).toEqual([
      'article.submitted',
      'article.approved',
      'article.published',
    ]);
    expect(published.correlationId).toBe(chain[0].eventId);
  });

  it('US-07 Prix anormal envoyé en revue manuelle', async () => {
    // Étant donné une catégorie dont le prix médian est 50 € (5 articles publiés)
    const ids = await Promise.all(Array.from({ length: 5 }, () => submit({ priceCents: 5_000 })));
    await Promise.all(ids.map((articleId) => reaches(articleId, 'PUBLIE')));
    expect(await moderation.get(DataSource).getRepository(ObservedPrice).count()).toBe(5);

    // Quand un article de cette catégorie est soumis à 400 €
    const id = await submit({ priceCents: 40_000 });

    // Alors l'article passe au statut "EN_REVUE"
    await reaches(id, 'EN_REVUE');
    await http().get(`/articles/${id}`).expect(404);
    // Et une alerte de fraude "PRIX_ANORMAL" est enregistrée
    const alerts = await moderation.get(DataSource).getRepository(FraudAlert).find();
    expect(alerts).toEqual([expect.objectContaining({ articleId: id, reason: 'PRIX_ANORMAL' })]);
  });

  it('US-07 Article non conforme rejeté', async () => {
    // Quand un article est soumis avec une description de 10 caractères
    const id = await submit({ description: 'Dix lettre' });

    // Alors il passe au statut "REJETÉ" avec le motif "DESCRIPTION_TROP_COURTE"
    const article = await reaches(id, 'REJETE');
    expect(article.rejectionReasons).toEqual(['DESCRIPTION_TROP_COURTE']);
    await http().get(`/articles/${id}`).expect(404);
  });

  it('US-09 Changement de prix historisé et diffusé', async () => {
    // Étant donné un article publié à 120 €
    const id = await submit({ priceCents: 12_000 });
    await reaches(id, 'PUBLIE');

    // Quand son vendeur passe le prix à 95 €
    await http().patch(`/articles/${id}/price`).set(SELLER).send({ priceCents: 9_500 }).expect(200);

    // Alors l'ancien et le nouveau prix sont historisés avec la date
    const history = await catalog
      .get(DataSource)
      .getRepository(PriceHistory)
      .find({ where: { articleId: id }, order: { changedAt: 'ASC' } });
    expect(history.map(({ priceCents }) => priceCents)).toEqual([12_000, 9_500]);

    // Et moderation-service le reçoit pour analyse de fraude
    const [change] = await eventually(
      () => moderation.get(DataSource).getRepository(PriceChange).findBy({ articleId: id }),
      (changes) => changes.length === 1,
    );
    expect(change).toMatchObject({
      previousPriceCents: 12_000,
      newPriceCents: 9_500,
      suspicious: false,
    });
  });

  it.each([
    'Contactez-moi : jean.dupont@gmail.com',
    'Appelez le 06 12 34 56 78',
    'Tel +33612345678 pour négocier',
  ])('US-08 Détection de coordonnées : %s', async (description) => {
    // Quand un article est soumis avec la description "<texte>"
    const id = await submit({ description });

    // Alors il passe au statut "REJETÉ" avec le motif "COORDONNEES_PERSONNELLES"
    const article = await reaches(id, 'REJETE');
    expect(article.rejectionReasons).toContain('COORDONNEES_PERSONNELLES');
    await http().get(`/articles/${id}`).expect(404);
  });
});
