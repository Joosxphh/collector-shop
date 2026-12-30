import { randomUUID } from 'node:crypto';
import { createEvent, EventTypes, MODERATION_ARTICLES_QUEUE } from '@collector/contracts';
import type { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { ModerationDecision } from '../../src/moderation/moderation-decision.entity';
import { SUBMITTED_ARTICLES_DLQ } from '../../src/moderation/submitted-articles.consumer';
import {
  createModerationApp,
  type Database,
  resetModeration,
  startDatabase,
} from '../support/moderation-app';
import {
  CONTAINER_TIMEOUT,
  EventBus,
  eventually,
  FaultInjector,
  type FaultyLink,
  INTERNAL_DETAIL,
  record,
  timedFetch,
} from '../support/shared';

// 2 s par aller-retour avec le broker : la reconnexion et la publication en demandent beaucoup.
jest.setTimeout(240_000);

/** COL-35 : moderation-service quand RabbitMQ ou PostgreSQL est lent. */
describe('Résilience : moderation-service', () => {
  let database: Database;
  let bus: EventBus;
  let faults: FaultInjector;
  let rabbitmq: FaultyLink;
  let postgres: FaultyLink;
  let app: INestApplication;

  beforeAll(async () => {
    [database, bus, faults] = await Promise.all([
      startDatabase(),
      EventBus.start(),
      FaultInjector.start(),
    ]);
    rabbitmq = await faults.link('rabbitmq', bus.address);
    postgres = await faults.link('postgres', `${database.container.getIpAddress('bridge')}:5432`);
    app = await createModerationApp(
      postgres.through(database.moderationUrl),
      rabbitmq.through(bus.url),
    );
    await app.listen(0);
    await bus.waitForConsumer(MODERATION_ARTICLES_QUEUE.name);
  }, CONTAINER_TIMEOUT);

  afterAll(async () => {
    await app?.close();
    await Promise.all([database?.container.stop(), bus?.stop(), faults?.stop()]);
  });

  beforeEach(async () => {
    await resetModeration(app);
    await bus.clear();
  });

  afterEach(async () => {
    await Promise.all([rabbitmq.heal(), postgres.heal()]);
    await postgres.dropConnections();
  });

  const submitted = () =>
    createEvent(EventTypes.ARTICLE_SUBMITTED, 'catalog-service', {
      articleId: randomUUID(),
      sellerId: 'vendeur-1',
      categoryId: '5b1f3f0e-0000-4000-8000-000000000001',
      title: 'Affiche originale signée',
      description: 'Affiche de concert 1984, signée par le groupe, très bon état.',
      photoUrls: ['https://images.collector.test/affiche.jpg'],
      price: { amountInCents: 5_000, currency: 'EUR' },
    });
  const decisions = () => app.get(DataSource).getRepository(ModerationDecision).count();

  /** Une décision et un événement par article, malgré les livraisons en double. */
  async function expectOneResultEach(events: { eventId: string }[]): Promise<void> {
    for (const { eventId } of events) {
      await bus.waitFor('article.approved', (e) => e.correlationId === eventId, 150_000);
    }
    const approvals = (await bus.settle(3_000)).filter((e) => e.type === 'article.approved');
    // Livraison au moins une fois : seul un même eventId peut être republié.
    expect(new Set(approvals.map(({ eventId }) => eventId)).size).toBe(events.length);
    expect(await decisions()).toBe(events.length);
    expect(await bus.count(SUBMITTED_ARTICLES_DLQ)).toBe(0);
  }

  it('RabbitMQ lent (2 s) : traite chaque article une seule fois, doublons compris', async () => {
    await rabbitmq.slow(2_000);
    const events = Array.from({ length: 5 }, submitted);
    const start = Date.now();
    for (const event of [...events, ...events]) {
      await bus.publish(event);
    }

    await eventually(decisions, (count) => count === events.length, 30_000);
    record('moderation-service', 'RabbitMQ lent (2 s) : 5 articles contrôlés', {
      ms: Date.now() - start,
    });
    await expectOneResultEach(events);
    record('moderation-service', 'RabbitMQ lent (2 s) : 5 résultats publiés', {
      ms: Date.now() - start,
    });
  });

  it('RabbitMQ lent (2 s) et connexion perdue : reprend, sans doublon', async () => {
    await rabbitmq.slow(2_000);
    const events = Array.from({ length: 5 }, submitted);
    for (const event of events) {
      await bus.publish(event);
    }
    // Messages livrés mais acquittements perdus : le broker les livre de nouveau.
    await eventually(decisions, (count) => count > 0, 30_000);
    const start = Date.now();
    await rabbitmq.dropConnections();

    await expectOneResultEach(events);
    record('moderation-service', 'RabbitMQ lent (2 s) et connexion perdue : reprise complète', {
      ms: Date.now() - start,
    });
  });

  it.each([
    ['lent (8 s)', () => postgres.slow(8_000)],
    ['muet', () => postgres.mute()],
  ])('PostgreSQL %s : la disponibilité échoue, pas la vie', async (fault, inject) => {
    expect(await timedFetch(app, '/health/ready')).toMatchObject({ status: 200 });
    await inject();

    const ready = await timedFetch(app, '/health/ready');

    record('moderation-service', `PostgreSQL ${fault} : GET /health/ready`, ready);
    expect(ready.status).toBe(503);
    expect(ready.ms).toBeLessThan(2_000);
    expect(ready.body).not.toMatch(INTERNAL_DETAIL);
    expect(await timedFetch(app, '/health')).toMatchObject({ status: 200 });
  });
});
