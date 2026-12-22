import { createEvent, EventTypes } from '@collector/contracts';
import { Logger } from '@nestjs/common';
import type { DataSource, EntityManager } from 'typeorm';
import type { EventPublisher } from './event-publisher';
import { readMessagingConfig } from './messaging.config';
import type { MessagingService } from './messaging.service';
import { OutboxEvent } from './outbox-event.entity';
import { OutboxRelay } from './outbox-relay.service';

const pendingEvent = (n: number): OutboxEvent => {
  const envelope = createEvent(EventTypes.ARTICLE_SUBMITTED, 'catalog-service', {
    articleId: `a${n}`,
    sellerId: 'vendeur-1',
    title: `Article ${n}`,
    description: 'Description',
    categoryId: 'c1',
    photoUrls: [],
    price: { amountInCents: 1000, currency: 'EUR' },
  });
  return Object.assign(new OutboxEvent(), {
    id: envelope.eventId,
    type: envelope.type,
    envelope,
    attempts: 0,
    publishedAt: null,
    lastError: null,
  });
};

describe('OutboxRelay.relayPending', () => {
  let events: OutboxEvent[];
  let updates: Array<{ id: string; changes: Partial<OutboxEvent> }>;
  let query: Record<string, jest.Mock>;
  let publisher: jest.Mocked<EventPublisher>;
  let relay: OutboxRelay;

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    events = [pendingEvent(1), pendingEvent(2), pendingEvent(3)];
    updates = [];
    query = {};
    for (const method of ['where', 'orderBy', 'addOrderBy', 'limit', 'setLock', 'setOnLocked']) {
      query[method] = jest.fn(() => query);
    }
    query.getMany = jest.fn(async () => events);
    const manager = {
      createQueryBuilder: jest.fn(() => query),
      update: jest.fn(async (_target: unknown, id: string, changes: Partial<OutboxEvent>) => {
        updates.push({ id, changes });
      }),
    } as unknown as EntityManager;
    const dataSource = {
      transaction: (work: (m: EntityManager) => Promise<unknown>) => work(manager),
    } as unknown as DataSource;
    const messaging = {
      config: readMessagingConfig({ OUTBOX_BATCH_SIZE: '10' }),
    } as MessagingService;
    publisher = { publish: jest.fn().mockResolvedValue(undefined) };
    relay = new OutboxRelay(dataSource, messaging);
  });

  afterEach(() => jest.restoreAllMocks());

  it('verrouille un lot d’événements en attente (SKIP LOCKED), du plus ancien au plus récent', async () => {
    await relay.relayPending(publisher);
    expect(query.where).toHaveBeenCalledWith('event.publishedAt IS NULL');
    expect(query.orderBy).toHaveBeenCalledWith('event.createdAt', 'ASC');
    expect(query.limit).toHaveBeenCalledWith(10);
    expect(query.setLock).toHaveBeenCalledWith('pessimistic_write');
    expect(query.setOnLocked).toHaveBeenCalledWith('skip_locked');
  });

  it('publie chaque enveloppe telle quelle et la marque envoyée après confirmation', async () => {
    const result = await relay.relayPending(publisher);

    expect(result).toEqual({ published: 3, failed: false });
    expect(publisher.publish.mock.calls.map(([event]) => event)).toEqual(
      events.map((e) => e.envelope),
    );
    expect(updates.map((u) => u.id)).toEqual(events.map((e) => e.id));
    for (const { changes } of updates) {
      expect(changes).toEqual({ publishedAt: expect.any(Date), attempts: 1, lastError: null });
    }
  });

  it('s’arrête au premier échec : l’événement reste en attente, les suivants ne sont pas tentés', async () => {
    publisher.publish
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('broker indisponible'));

    const result = await relay.relayPending(publisher);

    expect(result).toEqual({ published: 1, failed: true });
    expect(publisher.publish).toHaveBeenCalledTimes(2);
    expect(updates).toEqual([
      { id: events[0].id, changes: expect.objectContaining({ publishedAt: expect.any(Date) }) },
      {
        id: events[1].id,
        changes: { attempts: 1, lastError: 'Error: broker indisponible' },
      },
    ]);
  });

  it('ne fait rien sans événement en attente', async () => {
    events = [];
    expect(await relay.relayPending(publisher)).toEqual({ published: 0, failed: false });
    expect(publisher.publish).not.toHaveBeenCalled();
  });
});
