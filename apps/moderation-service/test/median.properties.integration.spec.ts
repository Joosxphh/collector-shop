import { randomUUID } from 'node:crypto';
import { createEvent, EventTypes } from '@collector/contracts';
import type { INestApplication } from '@nestjs/common';
import fc from 'fast-check';
import { DataSource } from 'typeorm';
import { ModerationDecision } from '../src/moderation/moderation-decision.entity';
import { ModerationService } from '../src/moderation/moderation.service';
import { ObservedPrice } from '../src/moderation/observed-price.entity';
import { createModerationApp, type Database, startDatabase } from './support/moderation-app';
import { CONTAINER_TIMEOUT } from './support/shared';

/**
 * COL-33 : propriétés de la médiane (docs/tests/proprietes.md). Le seuil de 5 articles et la
 * médiane sont calculés en SQL : les propriétés passent par le service et un PostgreSQL réel.
 */
describe('COL-33 : propriétés de la médiane (moderation-service)', () => {
  const RUNS = { numRuns: 100 };
  const price = fc.integer({ min: 1, max: 2_147_483_647 });

  let database: Database;
  let app: INestApplication;

  beforeAll(async () => {
    database = await startDatabase();
    app = await createModerationApp(database.moderationUrl);
  }, CONTAINER_TIMEOUT);

  afterAll(async () => {
    await app?.close();
    await database?.container.stop();
  });

  /** Soumet un article dans une catégorie neuve contenant ces prix approuvés. */
  async function review(approvedPrices: number[], amountInCents: number) {
    const categoryId = randomUUID();
    const dataSource = app.get(DataSource);
    if (approvedPrices.length > 0) {
      await dataSource
        .getRepository(ObservedPrice)
        .insert(
          approvedPrices.map((priceCents) => ({ articleId: randomUUID(), categoryId, priceCents })),
        );
    }
    const event = createEvent(EventTypes.ARTICLE_SUBMITTED, 'catalog-service', {
      articleId: randomUUID(),
      sellerId: 'vendeur-1',
      categoryId,
      title: 'Affiche originale signée',
      description: 'Affiche de concert en très bon état, conservée à plat.',
      photoUrls: ['https://images.collector.test/affiche.jpg'],
      price: { amountInCents, currency: 'EUR' },
    });
    await app.get(ModerationService).review(event);
    return dataSource.getRepository(ModerationDecision).findOneByOrFail({ eventId: event.eventId });
  }

  it('avec moins de 5 articles approuvés, le contrôle ne s’applique jamais', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(price, { maxLength: 4 }), price, async (approved, submitted) => {
        expect(await review(approved, submitted)).toMatchObject({
          outcome: 'APPROUVE',
          medianCents: null,
        });
      }),
      RUNS,
    );
  });

  it('le prix médian ne déclenche jamais d’alerte', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(price, { minLength: 5, maxLength: 12 }), async (approved) => {
        const sorted = approved.toSorted((a, b) => a - b);
        const middle = sorted.length / 2;
        const median = (sorted[Math.ceil(middle) - 1] + sorted[Math.floor(middle)]) / 2;
        // Au centime près : la médiane d'un nombre pair de prix peut tomber sur un demi-centime.
        expect(await review(approved, Math.round(median))).toMatchObject({
          outcome: 'APPROUVE',
          medianCents: median,
        });
      }),
      RUNS,
    );
  });
});
