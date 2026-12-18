import { createEvent, EventTypes } from '@collector/contracts';
import { Logger } from '@nestjs/common';
import type { Channel, ConsumeMessage } from 'amqplib';
import { readMessagingConfig } from '../messaging/messaging.config';
import type { MessagingService } from '../messaging/messaging.service';
import { UnprocessableMessageError } from './moderation-result';
import {
  attemptNumber,
  MODERATION_RESULTS_MAX_ATTEMPTS,
  ModerationResultsConsumer,
} from './moderation-results.consumer';
import type { ModerationResultsService } from './moderation-results.service';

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

describe('ModerationResultsConsumer.handle', () => {
  let channel: jest.Mocked<Pick<Channel, 'ack' | 'nack'>>;
  let results: jest.Mocked<Pick<ModerationResultsService, 'apply'>>;
  let consumer: ModerationResultsConsumer;

  beforeEach(() => {
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
    }
    channel = { ack: jest.fn(), nack: jest.fn() };
    results = { apply: jest.fn().mockResolvedValue('apply') };
    const messaging = {
      config: readMessagingConfig({ CONSUMER_RETRY_DELAY_MS: '1' }),
    } as MessagingService;
    consumer = new ModerationResultsConsumer(
      messaging,
      results as unknown as ModerationResultsService,
    );
  });

  afterEach(() => jest.restoreAllMocks());

  const handle = (message: ConsumeMessage) =>
    consumer.handle(channel as unknown as Channel, message);

  it('acquitte après application de la décision', async () => {
    const message = delivery();
    await handle(message);
    expect(results.apply).toHaveBeenCalledWith(event);
    expect(channel.ack).toHaveBeenCalledWith(message);
    expect(channel.nack).not.toHaveBeenCalled();
  });

  it('acquitte un doublon', async () => {
    results.apply.mockResolvedValue('already-applied');
    await handle(delivery());
    expect(channel.ack).toHaveBeenCalledTimes(1);
  });

  it('envoie un message illisible en lettres mortes, sans le remettre en file', async () => {
    const message = delivery(Buffer.from('pas du json'));
    await handle(message);
    expect(results.apply).not.toHaveBeenCalled();
    expect(channel.nack).toHaveBeenCalledWith(message, false, false);
  });

  it('envoie en lettres mortes une décision impossible à appliquer', async () => {
    results.apply.mockRejectedValue(new UnprocessableMessageError('article introuvable'));
    const message = delivery();
    await handle(message);
    expect(channel.nack).toHaveBeenCalledWith(message, false, false);
  });

  it('remet en file après un échec passager', async () => {
    results.apply.mockRejectedValue(new Error('connexion à PostgreSQL perdue'));
    const message = delivery();
    await handle(message);
    expect(channel.nack).toHaveBeenCalledWith(message, false, true);
    expect(channel.ack).not.toHaveBeenCalled();
  });

  it('envoie en lettres mortes au dernier essai d’un échec passager', async () => {
    results.apply.mockRejectedValue(new Error('connexion à PostgreSQL perdue'));
    const message = delivery(undefined, {
      'x-acquired-count': MODERATION_RESULTS_MAX_ATTEMPTS - 1,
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
