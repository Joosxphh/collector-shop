import { randomUUID } from 'node:crypto';
import {
  type ArticleSubmittedPayload,
  createEvent,
  EventTypes,
  MODERATION_ARTICLES_QUEUE,
} from '@collector/contracts';
import { CONSUMER_MAX_ATTEMPTS, OutboxRelay } from '@collector/messaging';
import type { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { FraudAlert } from '../src/moderation/fraud-alert.entity';
import { ModerationDecision } from '../src/moderation/moderation-decision.entity';
import { ModerationService } from '../src/moderation/moderation.service';
import { ObservedPrice } from '../src/moderation/observed-price.entity';
import { SUBMITTED_ARTICLES_DLQ } from '../src/moderation/submitted-articles.consumer';
import {
  createModerationApp,
  type Database,
  resetModeration,
  startDatabase,
} from './support/moderation-app';
import { CONTAINER_TIMEOUT, EventBus, eventually } from './support/shared';

const CATEGORY = '5b1f3f0e-0000-4000-8000-000000000001';
const OTHER_CATEGORY = '5b1f3f0e-0000-4000-8000-000000000002';

/** US-07 (COL-15) : moderation-service seul, PostgreSQL et RabbitMQ réels. */
describe('US-07 : Contrôle automatique de l’article (moderation-service)', () => {
  let database: Database;
  let bus: EventBus;
  let app: INestApplication;

  beforeAll(async () => {
    [database, bus] = await Promise.all([startDatabase(), EventBus.start()]);
    app = await createModerationApp(database.moderationUrl, bus.url);
    await bus.waitForConsumer(MODERATION_ARTICLES_QUEUE.name);
  }, CONTAINER_TIMEOUT);

  afterAll(async () => {
    await app?.close();
    await Promise.all([database?.container.stop(), bus?.stop()]);
  });

  beforeEach(async () => {
    await resetModeration(app);
    await bus.clear();
    await bus.getAll(SUBMITTED_ARTICLES_DLQ);
  });

  afterEach(() => jest.restoreAllMocks());

  const repository = <T extends object>(entity: new () => T) =>
    app.get(DataSource).getRepository(entity);

  const submitted = (overrides: Partial<ArticleSubmittedPayload> = {}) =>
    createEvent(EventTypes.ARTICLE_SUBMITTED, 'catalog-service', {
      articleId: randomUUID(),
      sellerId: 'vendeur-1',
      categoryId: CATEGORY,
      title: 'Affiche originale signée',
      description: 'Affiche de concert 1984, signée par le groupe, très bon état.',
      photoUrls: ['https://images.collector.test/affiche.jpg'],
      price: { amountInCents: 5_000, currency: 'EUR' },
      ...overrides,
    });

  const observe = (categoryId: string, ...prices: number[]) =>
    repository(ObservedPrice).insert(
      prices.map((priceCents) => ({ articleId: randomUUID(), categoryId, priceCents })),
    );

  /** Résultat publié pour une soumission (corrélé à son eventId). */
  const resultOf = (type: string, submission: { eventId: string }) =>
    bus.waitFor(type, (e) => e.correlationId === submission.eventId);

  it('US-07 Article conforme publié automatiquement', async () => {
    const event = submitted();
    await bus.publish(event);

    expect(await resultOf('article.approved', event)).toMatchObject({
      source: 'moderation-service',
      payload: { articleId: event.payload.articleId, moderatorId: 'moderation-automatique' },
    });
    expect(await repository(ModerationDecision).find()).toEqual([
      expect.objectContaining({
        eventId: event.eventId,
        articleId: event.payload.articleId,
        outcome: 'APPROUVE',
        reasons: [],
        medianCents: null,
      }),
    ]);
    // Son prix compte désormais dans la médiane de la catégorie
    expect(await repository(ObservedPrice).find()).toEqual([
      expect.objectContaining({ articleId: event.payload.articleId, priceCents: 5_000 }),
    ]);
  });

  it('US-07 Prix anormal envoyé en revue manuelle', async () => {
    // Étant donné une catégorie dont le prix médian est 50 € (6 articles, médiane entre 40 et 60 €),
    // l'autre catégorie n'entrant pas dans le calcul
    await observe(CATEGORY, 1_000, 3_000, 4_000, 6_000, 7_000, 90_000);
    await observe(OTHER_CATEGORY, 900_000);

    // Quand un article de cette catégorie est soumis à 400 €
    const event = submitted({ price: { amountInCents: 40_000, currency: 'EUR' } });
    await bus.publish(event);

    // Alors la mise en revue est demandée et l'alerte est publiée
    const { articleId, sellerId } = event.payload;
    expect((await resultOf('article.review_required', event)).payload).toEqual({
      articleId,
      reasons: ['PRIX_ANORMAL'],
    });
    const alert = await resultOf('fraud.alert', event);
    expect(alert.payload).toEqual({
      articleId,
      sellerId,
      severity: 'medium',
      reason: 'PRIX_ANORMAL',
    });
    // Et une alerte de fraude "PRIX_ANORMAL" est enregistrée
    expect(await repository(FraudAlert).find()).toEqual([
      expect.objectContaining({
        id: alert.eventId,
        decisionEventId: event.eventId,
        articleId,
        reason: 'PRIX_ANORMAL',
      }),
    ]);
    expect(await repository(ModerationDecision).findOneByOrFail({ articleId })).toMatchObject({
      outcome: 'EN_REVUE',
      medianCents: 5_000,
    });
    // (le prix anormal ne modifie pas la médiane)
    expect(await repository(ObservedPrice).countBy({ categoryId: CATEGORY })).toBe(6);
  });

  it('US-07 Article non conforme rejeté', async () => {
    const event = submitted({ description: 'Dix lettre' });
    await bus.publish(event);

    expect((await resultOf('article.rejected', event)).payload).toEqual({
      articleId: event.payload.articleId,
      moderatorId: 'moderation-automatique',
      reasons: ['DESCRIPTION_TROP_COURTE'],
    });
    expect(await repository(ObservedPrice).count()).toBe(0);
  });

  describe('compléments', () => {
    it('ne contrôle le prix qu’à partir de 5 articles approuvés dans la catégorie', async () => {
      // Étant donné 4 articles approuvés à 50 € (et d'autres dans une autre catégorie)
      await observe(CATEGORY, 5_000, 5_000, 5_000, 5_000);
      await observe(OTHER_CATEGORY, 5_000, 5_000);
      const expensive = () => submitted({ price: { amountInCents: 40_000, currency: 'EUR' } });

      // Alors un article à 400 € est approuvé : la médiane n'est pas représentative
      const fifth = expensive();
      await bus.publish(fifth);
      await resultOf('article.approved', fifth);
      expect(
        await repository(ModerationDecision).findOneByOrFail({ eventId: fifth.eventId }),
      ).toMatchObject({ outcome: 'APPROUVE', medianCents: null });

      // Et le suivant, avec 5 articles approuvés, est envoyé en revue
      const sixth = expensive();
      await bus.publish(sixth);
      await resultOf('article.review_required', sixth);
    });

    it('traite un message en double une seule fois : un seul résultat publié', async () => {
      const event = submitted();
      await bus.publish(event);
      await bus.publish(event);

      await resultOf('article.approved', event);
      const approvals = (await bus.settle(1_500)).filter((e) => e.type === 'article.approved');
      expect(approvals).toHaveLength(1);
      expect(await repository(ModerationDecision).count()).toBe(1);
      expect(await bus.count(SUBMITTED_ARTICLES_DLQ)).toBe(0);
    });

    it('annonce la décision sans attendre la scrutation, et rien pour un doublon', async () => {
      const notify = jest.spyOn(app.get(OutboxRelay), 'notify');
      const event = submitted();
      const service = app.get(ModerationService);

      expect(await service.review(event)).toBe('APPROUVE');
      expect(notify).toHaveBeenCalledTimes(1);
      expect(await service.review(event)).toBe('already-processed');
      expect(notify).toHaveBeenCalledTimes(1);
    });

    it('ne décide qu’une fois si le même message est traité en parallèle', async () => {
      const event = submitted();
      const service = app.get(ModerationService);
      const outcomes = await Promise.all([1, 2, 3].map(() => service.review(event)));
      expect(outcomes.filter((outcome) => outcome === 'already-processed')).toHaveLength(2);
      expect(outcomes).toContain('APPROUVE');
    });

    it('envoie en lettres mortes un message invalide, sans bloquer les suivants', async () => {
      const event = submitted();
      await bus.publishRaw('article.submitted', Buffer.from('{pas du json'));
      await bus.publish(event);

      // (décision lue en base : le bus d'observation ne lit que du JSON)
      await eventually(
        () => repository(ModerationDecision).countBy({ eventId: event.eventId }),
        (count) => count === 1,
      );
      await eventually(
        () => bus.count(SUBMITTED_ARTICLES_DLQ),
        (count) => count === 1,
      );
      expect(await bus.getAll(SUBMITTED_ARTICLES_DLQ)).toEqual(['{pas du json']);
    });

    it('réessaie après un échec passager, puis abandonne en lettres mortes', async () => {
      const review = jest
        .spyOn(app.get(ModerationService), 'review')
        .mockRejectedValue(new Error('base indisponible'));
      await bus.publish(submitted());

      await eventually(
        () => bus.count(SUBMITTED_ARTICLES_DLQ),
        (count) => count === 1,
      );
      expect(review).toHaveBeenCalledTimes(CONSUMER_MAX_ATTEMPTS);
    });
  });
});
