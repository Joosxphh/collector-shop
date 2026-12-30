import { createServer } from 'node:net';
import { EVENTS_EXCHANGE, EVENTS_EXCHANGE_TYPE, type CollectorEvent } from '@collector/contracts';
import { type Channel, type ChannelModel, connect } from 'amqplib';
import {
  GenericContainer,
  getContainerRuntimeClient,
  type StartedTestContainer,
  Wait,
} from 'testcontainers';

/** Même image que docker-compose.yml. */
const RABBITMQ_IMAGE = 'rabbitmq:4-management-alpine';
const USER = 'collector';
const PASSWORD = 'collector';
/** File d'observation durable : elle survit à un redémarrage du broker. */
const SPY_QUEUE = 'test.spy';

/**
 * RabbitMQ jetable pour les tests d'intégration.
 *
 * - Port hôte fixe : le broker peut être arrêté puis redémarré (stopBroker/startBroker) sans
 *   que l'URL connue du service change.
 * - File d'observation liée à collector.events : ce que le service publie réellement.
 * - publish() : simule un autre service (moderation-service, par exemple).
 */
export class EventBus {
  /** Événements observés, dans l'ordre de réception. */
  readonly received: CollectorEvent[] = [];

  private constructor(
    private readonly container: StartedTestContainer,
    readonly url: string,
  ) {}

  static async start(): Promise<EventBus> {
    const port = await freePort();
    const container = await new GenericContainer(RABBITMQ_IMAGE)
      .withEnvironment({ RABBITMQ_DEFAULT_USER: USER, RABBITMQ_DEFAULT_PASS: PASSWORD })
      .withExposedPorts({ container: 5672, host: port })
      .withWaitStrategy(Wait.forLogMessage(/Server startup complete/))
      .withStartupTimeout(120_000)
      .start();
    const bus = new EventBus(
      container,
      `amqp://${USER}:${PASSWORD}@${container.getHost()}:${port}`,
    );
    await bus.withChannel(async (channel) => {
      await channel.assertExchange(EVENTS_EXCHANGE, EVENTS_EXCHANGE_TYPE, { durable: true });
      await channel.assertQueue(SPY_QUEUE, { durable: true });
      await channel.bindQueue(SPY_QUEUE, EVENTS_EXCHANGE, '#');
    });
    return bus;
  }

  /** Adresse du broker vue des autres conteneurs (Toxiproxy). */
  get address(): string {
    return `${this.container.getIpAddress('bridge')}:5672`;
  }

  /** Publie un événement sur collector.events, comme le ferait un autre service. */
  async publish(event: CollectorEvent | { type: string; [key: string]: unknown }): Promise<void> {
    await this.publishRaw(event.type, Buffer.from(JSON.stringify(event)));
  }

  async publishRaw(routingKey: string, content: Buffer): Promise<void> {
    await this.withChannel(async (_channel, connection) => {
      const confirm = await connection.createConfirmChannel();
      confirm.publish(EVENTS_EXCHANGE, routingKey, content, { persistent: true });
      await confirm.waitForConfirms();
      await confirm.close();
    });
  }

  /** Vide la file d'observation et l'historique. */
  async clear(): Promise<void> {
    await this.withChannel((channel) => channel.purgeQueue(SPY_QUEUE));
    this.received.length = 0;
  }

  /** Récupère les nouveaux messages de la file d'observation. */
  async drain(): Promise<CollectorEvent[]> {
    const messages = await this.getAll(SPY_QUEUE);
    this.received.push(...messages.map((content) => JSON.parse(content) as CollectorEvent));
    return this.received;
  }

  /** Contenu brut (texte) des messages d'une file, retirés de la file. */
  async getAll(queue: string): Promise<string[]> {
    return this.withChannel(async (channel) => {
      const contents: string[] = [];
      for (;;) {
        const message = await channel.get(queue, { noAck: true });
        if (!message) {
          return contents;
        }
        contents.push(message.content.toString());
      }
    });
  }

  /** Nombre de messages prêts dans une file. */
  async count(queue: string): Promise<number> {
    return this.withChannel(async (channel) => (await channel.checkQueue(queue)).messageCount);
  }

  /**
   * Attend qu'un service consomme une file. Avant cela, la file n'est pas forcément liée à
   * l'exchange et un événement publié serait perdu.
   */
  async waitForConsumer(queue: string, timeoutMs = 20_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      // checkQueue échoue (et ferme le canal) tant que la file n'existe pas.
      const consumers = await this.withChannel(async (channel) => {
        channel.on('error', () => undefined);
        return (await channel.checkQueue(queue)).consumerCount;
      }).catch(() => 0);
      if (consumers > 0) {
        return;
      }
      if (Date.now() > deadline) {
        throw new Error(`Aucun consommateur sur ${queue} en ${timeoutMs} ms`);
      }
      await sleep(100);
    }
  }

  /** Attend qu'un événement satisfaisant le prédicat soit observé. */
  async waitFor(
    type: string,
    predicate: (event: CollectorEvent) => boolean = () => true,
    timeoutMs = 10_000,
  ): Promise<CollectorEvent> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const event = (await this.drain()).find(
        (candidate) => candidate.type === type && predicate(candidate),
      );
      if (event) {
        return event;
      }
      if (Date.now() > deadline) {
        throw new Error(`Aucun événement ${type} reçu en ${timeoutMs} ms`);
      }
      await sleep(100);
    }
  }

  /** Laisse au broker le temps d'acheminer d'éventuels messages, puis renvoie le total observé. */
  async settle(delayMs = 1_000): Promise<CollectorEvent[]> {
    await sleep(delayMs);
    return [...(await this.drain())];
  }

  /** Arrête le broker (conteneur conservé, données comprises). */
  async stopBroker(): Promise<void> {
    const client = await getContainerRuntimeClient();
    await client.container.stop(client.container.getById(this.container.getId()), {
      timeout: 10,
    });
  }

  /** Redémarre le broker et attend qu'il accepte de nouveau les connexions. */
  async startBroker(timeoutMs = 60_000): Promise<void> {
    const client = await getContainerRuntimeClient();
    await client.container.start(client.container.getById(this.container.getId()));
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      try {
        await this.withChannel(async () => undefined);
        return;
      } catch (error) {
        if (Date.now() > deadline) {
          throw error;
        }
        await sleep(250);
      }
    }
  }

  async stop(): Promise<void> {
    await this.container.stop();
  }

  private async withChannel<T>(
    work: (channel: Channel, connection: ChannelModel) => Promise<T>,
  ): Promise<T> {
    const connection = await connect(this.url);
    connection.on('error', () => undefined);
    try {
      const channel = await connection.createChannel();
      return await work(channel, connection);
    } finally {
      await connection.close().catch(() => undefined);
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Port TCP libre sur l'hôte. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, () => {
      const address = server.address();
      server.close(() =>
        typeof address === 'object' && address ? resolve(address.port) : reject(new Error('port')),
      );
    });
  });
}
