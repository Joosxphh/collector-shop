import { EVENTS_EXCHANGE, EVENTS_EXCHANGE_TYPE, type CollectorEvent } from '@collector/contracts';
import { RabbitMQContainer, type StartedRabbitMQContainer } from '@testcontainers/rabbitmq';
import { type Channel, type ChannelModel, connect } from 'amqplib';

/** Même image que docker-compose.yml. */
const RABBITMQ_IMAGE = 'rabbitmq:4-management-alpine';

/**
 * RabbitMQ jetable et file d'écoute liée à l'exchange collector.events : permet de vérifier
 * ce que le service publie réellement sur le bus.
 */
export class EventBus {
  readonly received: CollectorEvent[] = [];

  private constructor(
    readonly container: StartedRabbitMQContainer,
    private readonly connection: ChannelModel,
    private readonly channel: Channel,
  ) {}

  static async start(routingKey = '#'): Promise<EventBus> {
    const container = await new RabbitMQContainer(RABBITMQ_IMAGE).start();
    const connection = await connect(container.getAmqpUrl());
    const channel = await connection.createChannel();
    await channel.assertExchange(EVENTS_EXCHANGE, EVENTS_EXCHANGE_TYPE, { durable: true });
    const { queue } = await channel.assertQueue('', { exclusive: true });
    await channel.bindQueue(queue, EVENTS_EXCHANGE, routingKey);

    const bus = new EventBus(container, connection, channel);
    await channel.consume(
      queue,
      (message) => {
        if (message) {
          bus.received.push(JSON.parse(message.content.toString()) as CollectorEvent);
        }
      },
      { noAck: true },
    );
    return bus;
  }

  get url(): string {
    return this.container.getAmqpUrl();
  }

  clear(): void {
    this.received.length = 0;
  }

  /** Attend qu'un événement du type donné soit reçu. */
  async waitFor(type: string, timeoutMs = 5_000): Promise<CollectorEvent> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const event = this.received.find((candidate) => candidate.type === type);
      if (event) {
        return event;
      }
      if (Date.now() > deadline) {
        throw new Error(`Aucun événement ${type} reçu en ${timeoutMs} ms`);
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  /** Laisse au broker le temps d'acheminer un éventuel message, puis renvoie ce qui est reçu. */
  async settle(delayMs = 500): Promise<CollectorEvent[]> {
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    return [...this.received];
  }

  async stop(): Promise<void> {
    await this.connection.close().catch(() => undefined);
    await this.container.stop();
  }
}
