import {
  type ConsumerQueue,
  createEvent,
  EventTypes,
  MODERATION_ARTICLES_QUEUE,
} from '@collector/contracts';
import { Global, type INestApplicationContext, Injectable, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { DataSource } from 'typeorm';
import {
  deadLetterQueue,
  enqueueEvent,
  MessagingModule,
  MessagingService,
  OutboxEvent,
  OutboxModule,
  OutboxRelay,
  parseEnvelope,
  QueueConsumer,
} from '../src';
import { EventBus } from './support/event-bus';
import { eventually } from './support/eventually';

const CONTAINER_TIMEOUT = 180_000;
const QUEUE: ConsumerQueue = { name: 'test.approvals', bindings: [EventTypes.ARTICLE_APPROVED] };
const DLQ = deadLetterQueue(QUEUE.name);

@Injectable()
class ApprovalsConsumer extends QueueConsumer {
  readonly received: string[] = [];

  constructor(messaging: MessagingService) {
    super(messaging, QUEUE);
  }

  protected async process(content: Buffer): Promise<void> {
    this.received.push(parseEnvelope(content, [EventTypes.ARTICLE_APPROVED]).eventId);
  }

  /** Ferme le canal sans fermer la connexion, comme une erreur de canal. */
  async dropChannel(): Promise<void> {
    await this['active']?.channel.close();
  }
}

/** Paquet de messagerie dans une application NestJS minimale, PostgreSQL et RabbitMQ réels. */
describe('Messagerie partagée', () => {
  let postgres: StartedPostgreSqlContainer;
  let bus: EventBus;
  let dataSource: DataSource;
  let app: INestApplicationContext;
  let consumer: ApprovalsConsumer;

  beforeAll(async () => {
    [postgres, bus] = await Promise.all([
      new PostgreSqlContainer('postgres:17-alpine').start(),
      EventBus.start(),
    ]);
    dataSource = new DataSource({
      type: 'postgres',
      url: postgres.getConnectionUri(),
      entities: [OutboxEvent],
      synchronize: true,
    });
    await dataSource.initialize();

    Object.assign(process.env, {
      RABBITMQ_URL: bus.url,
      OUTBOX_POLL_INTERVAL_MS: '200',
      OUTBOX_RETRY_DELAY_MS: '300',
      AMQP_RECONNECT_DELAY_MS: '300',
      CONSUMER_RETRY_DELAY_MS: '200',
    });

    @Global()
    @Module({
      providers: [{ provide: DataSource, useValue: dataSource }],
      exports: [DataSource],
    })
    class DatabaseModule {}

    const moduleRef = await Test.createTestingModule({
      imports: [DatabaseModule, MessagingModule, OutboxModule],
      providers: [ApprovalsConsumer],
    }).compile();
    app = await moduleRef.init();
    consumer = app.get(ApprovalsConsumer);
    await bus.waitForConsumer(QUEUE.name);
  }, CONTAINER_TIMEOUT);

  afterAll(async () => {
    await app?.close();
    await dataSource?.destroy();
    await Promise.all([postgres?.stop(), bus?.stop()]);
  });

  beforeEach(async () => {
    await bus.clear();
    consumer.received.length = 0;
  });

  const approved = () =>
    createEvent(EventTypes.ARTICLE_APPROVED, 'test', { articleId: 'a1', moderatorId: 'mod-1' });

  /** Enregistre un événement dans une transaction, puis prévient le relais. */
  async function emit(event: Parameters<typeof enqueueEvent>[1]): Promise<void> {
    await dataSource.transaction((manager) => enqueueEvent(manager, event));
    app.get(OutboxRelay).notify();
  }

  const consumed = (eventId: string, timeoutMs?: number) =>
    eventually(
      async () => consumer.received,
      (ids) => ids.includes(eventId),
      timeoutMs,
    );

  it('publie un événement de l’outbox, le marque envoyé et le remet au consommateur', async () => {
    const event = approved();
    await emit(event);

    expect(await consumed(event.eventId)).toEqual([event.eventId]);
    const row = await eventually(
      () => dataSource.getRepository(OutboxEvent).findOneByOrFail({ id: event.eventId }),
      ({ publishedAt }) => publishedAt !== null,
    );
    expect(row).toMatchObject({ attempts: 1, lastError: null });
  });

  it('conserve un événement dont le consommateur n’a encore jamais démarré', async () => {
    const event = createEvent(EventTypes.ARTICLE_SUBMITTED, 'test', {
      articleId: 'a1',
      sellerId: 's1',
      title: 'Titre',
      description: 'Description',
      categoryId: 'c1',
      photoUrls: [],
      price: { amountInCents: 100, currency: 'EUR' },
    });
    await emit(event);

    await bus.waitFor(event.type);
    const waiting = await bus.getAll(MODERATION_ARTICLES_QUEUE.name);
    expect(waiting.map((content) => JSON.parse(content))).toEqual([event]);
  });

  it('écarte un message illisible en lettres mortes', async () => {
    await bus.publishRaw(EventTypes.ARTICLE_APPROVED, Buffer.from('illisible'));

    await eventually(
      () => bus.count(DLQ),
      (count) => count === 1,
    );
    expect(await bus.getAll(DLQ)).toEqual(['illisible']);
    expect(consumer.received).toEqual([]);
  });

  it('reprend la consommation après la fermeture du canal', async () => {
    await consumer.dropChannel();

    const event = approved();
    await bus.publish(event);
    expect(await consumed(event.eventId)).toEqual([event.eventId]);
  });

  it(
    'garde l’événement pendant un arrêt du broker, puis reprend publication et consommation',
    async () => {
      await bus.stopBroker();
      const event = approved();
      await emit(event);
      const pending = await eventually(
        () => dataSource.getRepository(OutboxEvent).findOneByOrFail({ id: event.eventId }),
        ({ attempts }) => attempts >= 1,
      );
      expect(pending.publishedAt).toBeNull();

      await bus.startBroker();
      expect(await consumed(event.eventId, 30_000)).toContain(event.eventId);
    },
    CONTAINER_TIMEOUT,
  );
});

it('sans RABBITMQ_URL, la messagerie est désactivée', () => {
  const url = process.env.RABBITMQ_URL;
  delete process.env.RABBITMQ_URL;
  try {
    const messaging = new MessagingService();
    expect(messaging.connection).toBeUndefined();
    expect(messaging.publisher).toBeUndefined();
  } finally {
    if (url) {
      process.env.RABBITMQ_URL = url;
    }
  }
});
