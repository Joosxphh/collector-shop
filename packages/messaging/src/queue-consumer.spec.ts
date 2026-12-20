import { createEvent, EventTypes } from '@collector/contracts';
import { Logger } from '@nestjs/common';
import type { Channel, ConsumeMessage } from 'amqplib';
import { UnprocessableMessageError } from './event-parser';
import { readMessagingConfig } from './messaging.config';
import type { MessagingService } from './messaging.service';
import { attemptNumber, CONSUMER_MAX_ATTEMPTS, QueueConsumer } from './queue-consumer';

const event = createEvent(EventTypes.ARTICLE_APPROVED, 'moderation-service', {
  articleId: '0b9c4c1e-5c0e-4b8e-9d55-2f4ad5a1f001',
  moderatorId: 'mod-1',
});

const delivery = (
  content: Buffer = Buffer.from(JSON.stringify(event)),
  headers: Record<string, unknown> = {},
) =>
  ({
    content,
    fields: { deliveryTag: 1 },
    properties: { messageId: event.eventId, headers },
  }) as unknown as ConsumeMessage;

class TestConsumer extends QueueConsumer {
  constructor(
    messaging: MessagingService,
    private readonly work: (content: Buffer) => Promise<void>,
  ) {
    super(messaging, { name: 'test.queue', bindings: [EventTypes.ARTICLE_APPROVED] });
  }

  protected process(content: Buffer): Promise<void> {
    return this.work(content);
  }
}

describe('QueueConsumer.handle', () => {
  let channel: jest.Mocked<Pick<Channel, 'ack' | 'nack'>>;
  let work: jest.Mock<Promise<void>, [Buffer]>;
  let consumer: TestConsumer;

  beforeEach(() => {
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
    }
    channel = { ack: jest.fn(), nack: jest.fn() };
    work = jest.fn<Promise<void>, [Buffer]>().mockResolvedValue(undefined);
    const messaging = {
      config: readMessagingConfig({ CONSUMER_RETRY_DELAY_MS: '1' }),
    } as MessagingService;
    consumer = new TestConsumer(messaging, work);
  });

  afterEach(() => jest.restoreAllMocks());

  const handle = (message: ConsumeMessage) =>
    consumer.handle(channel as unknown as Channel, message);

  it('acquitte une fois le traitement terminé', async () => {
    const message = delivery();
    await handle(message);
    expect(work).toHaveBeenCalledWith(message.content);
    expect(channel.ack).toHaveBeenCalledWith(message);
    expect(channel.nack).not.toHaveBeenCalled();
  });

  it('envoie aussitôt en lettres mortes un message impossible à traiter, sans le remettre en file', async () => {
    work.mockRejectedValue(new UnprocessableMessageError('article introuvable'));
    const message = delivery();
    await handle(message);
    expect(channel.nack).toHaveBeenCalledWith(message, false, false);
  });

  it('remet en file après un échec passager', async () => {
    work.mockRejectedValue(new Error('connexion à PostgreSQL perdue'));
    const message = delivery();
    await handle(message);
    expect(channel.nack).toHaveBeenCalledWith(message, false, true);
    expect(channel.ack).not.toHaveBeenCalled();
  });

  it('envoie en lettres mortes au dernier essai d’un échec passager', async () => {
    work.mockRejectedValue(new Error('connexion à PostgreSQL perdue'));
    const message = delivery(undefined, {
      'x-acquired-count': CONSUMER_MAX_ATTEMPTS - 1,
    });
    await handle(message);
    expect(channel.nack).toHaveBeenCalledWith(message, false, false);
  });

  it('tolère un canal fermé au moment de l’acquittement', async () => {
    channel.ack.mockImplementation(() => {
      throw new Error('Channel closed');
    });
    await expect(handle(delivery())).resolves.toBeUndefined();
  });
});

describe('attemptNumber', () => {
  it.each([
    [{}, 1],
    [{ 'x-acquired-count': 2 }, 3],
    [{ 'x-delivery-count': 1 }, 2],
    [{ 'x-acquired-count': 2, 'x-delivery-count': 1 }, 4],
    [{ 'x-acquired-count': 'abc' }, 1],
  ])('%j -> essai %i', (headers, expected) => {
    expect(attemptNumber(delivery(undefined, headers))).toBe(expected);
  });

  it('vaut 1 sans en-têtes', () => {
    const message = { properties: {} } as ConsumeMessage;
    expect(attemptNumber(message)).toBe(1);
  });
});
