import { randomUUID } from 'node:crypto';
import { createEvent, EventTypes, MODERATION_PRICE_CHANGES_QUEUE } from '@collector/contracts';
import { OutboxRelay } from '@collector/messaging';
import type { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { FraudAlert } from '../src/moderation/fraud-alert.entity';
import { PriceChange } from '../src/moderation/price-change.entity';
import { PRICE_CHANGES_DLQ } from '../src/moderation/price-changes.consumer';
import { PriceChangesService } from '../src/moderation/price-changes.service';
import {
  createModerationApp,
  type Database,
  resetModeration,
  startDatabase,
} from './support/moderation-app';
import { CONTAINER_TIMEOUT, EventBus, eventually } from './support/shared';

/** US-09 (COL-17) : analyse de fraude des changements de prix. */
describe('US-09 : Modifier le prix et alerter la fraude (moderation-service)', () => {
  let database: Database;
  let bus: EventBus;
  let app: INestApplication;

  beforeAll(async () => {
    [database, bus] = await Promise.all([startDatabase(), EventBus.start()]);
    app = await createModerationApp(database.moderationUrl, bus.url);
    await bus.waitForConsumer(MODERATION_PRICE_CHANGES_QUEUE.name);
  }, CONTAINER_TIMEOUT);

  afterAll(async () => {
    await app?.close();
    await Promise.all([database?.container.stop(), bus?.stop()]);
  });

  beforeEach(async () => {
    await resetModeration(app);
    await bus.clear();
  });

  afterEach(() => jest.restoreAllMocks());

  const repository = <T extends object>(entity: new () => T) =>
    app.get(DataSource).getRepository(entity);

  const priceChanged = (previousCents: number, newCents: number) =>
    createEvent(EventTypes.ARTICLE_PRICE_CHANGED, 'catalog-service', {
      articleId: randomUUID(),
      sellerId: 'vendeur-1',
      title: 'Figurine Star Wars 1978',
      previousPrice: { amountInCents: previousCents, currency: 'EUR' },
      newPrice: { amountInCents: newCents, currency: 'EUR' },
    });
  const analysed = (count: number) =>
    eventually(
      () => repository(PriceChange).find(),
      (changes) => changes.length === count,
    );
  const alerts = (events: { type: string }[]) => events.filter((e) => e.type === 'fraud.alert');

  it('US-09 Changement de prix historisé et diffusé : reçu pour analyse de fraude', async () => {
    // Quand le prix d'un article passe de 120 € à 95 €
    const event = priceChanged(12_000, 9_500);
    await bus.publish(event);

    // Alors moderation-service le reçoit pour analyse de fraude
    expect(await analysed(1)).toEqual([
      expect.objectContaining({
        eventId: event.eventId,
        articleId: event.payload.articleId,
        previousPriceCents: 12_000,
        newPriceCents: 9_500,
        suspicious: false,
        changedAt: new Date(event.occurredAt),
      }),
    ]);
    // (variation de 21 %, sous le seuil : pas d'alerte)
    expect(alerts(await bus.settle())).toEqual([]);
  });

  it.each([
    ['baisse', 12_000, 5_000],
    ['hausse', 12_000, 40_000],
  ])('US-09 Alerte si la variation dépasse le seuil : %s', async (_case, previous, next) => {
    const event = priceChanged(previous, next);
    await bus.publish(event);

    const alert = await bus.waitFor('fraud.alert');
    expect(alert).toMatchObject({
      source: 'moderation-service',
      correlationId: event.eventId,
      payload: {
        articleId: event.payload.articleId,
        sellerId: 'vendeur-1',
        severity: 'medium',
        reason: 'VARIATION_PRIX_ANORMALE',
      },
    });
    expect(await repository(FraudAlert).find()).toEqual([
      expect.objectContaining({
        id: alert.eventId,
        decisionEventId: null,
        priceChangeEventId: event.eventId,
        reason: 'VARIATION_PRIX_ANORMALE',
      }),
    ]);
  });

  describe('compléments', () => {
    it('annonce l’alerte sans attendre la scrutation, et seulement s’il y en a une', async () => {
      const notify = jest.spyOn(app.get(OutboxRelay), 'notify');
      const service = app.get(PriceChangesService);

      expect(await service.analyse(priceChanged(12_000, 9_500))).toBe('normal');
      expect(notify).not.toHaveBeenCalled();
      expect(await service.analyse(priceChanged(12_000, 1_000))).toBe('suspicious');
      expect(notify).toHaveBeenCalledTimes(1);
    });

    it('traite un message en double une seule fois, même en parallèle', async () => {
      const event = priceChanged(12_000, 1_000);
      const service = app.get(PriceChangesService);

      const outcomes = await Promise.all([1, 2, 3].map(() => service.analyse(event)));
      expect(outcomes.sort()).toEqual(['already-processed', 'already-processed', 'suspicious']);
      await bus.publish(event);

      expect(alerts(await bus.settle(1_500))).toHaveLength(1);
      expect(await repository(FraudAlert).count()).toBe(1);
    });

    it('envoie un message invalide en lettres mortes, sans bloquer les suivants', async () => {
      const invalid = { ...priceChanged(12_000, 9_500), payload: { articleId: 'pas-un-uuid' } };
      await bus.publish(invalid);
      await bus.publish(priceChanged(12_000, 9_500));

      await analysed(1);
      await eventually(
        () => bus.count(PRICE_CHANGES_DLQ),
        (count) => count === 1,
      );
      expect(await bus.getAll(PRICE_CHANGES_DLQ)).toEqual([JSON.stringify(invalid)]);
    });
  });
});
