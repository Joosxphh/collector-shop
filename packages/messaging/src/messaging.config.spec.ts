import { readMessagingConfig } from './messaging.config';

describe('readMessagingConfig', () => {
  it('applique les valeurs par défaut, messagerie désactivée sans URL', () => {
    expect(readMessagingConfig({})).toEqual({
      url: undefined,
      exchange: 'collector.events',
      reconnectDelayMs: 2_000,
      outboxPollIntervalMs: 1_000,
      outboxRetryDelayMs: 5_000,
      outboxBatchSize: 50,
      consumerPrefetch: 10,
      consumerRetryDelayMs: 1_000,
    });
  });

  it('lit les variables d’environnement', () => {
    expect(
      readMessagingConfig({
        RABBITMQ_URL: 'amqp://u:p@broker:5672',
        RABBITMQ_EXCHANGE: 'autre.exchange',
        OUTBOX_POLL_INTERVAL_MS: '200',
        OUTBOX_BATCH_SIZE: '5',
        CONSUMER_PREFETCH: '3',
      }),
    ).toMatchObject({
      url: 'amqp://u:p@broker:5672',
      exchange: 'autre.exchange',
      outboxPollIntervalMs: 200,
      outboxBatchSize: 5,
      consumerPrefetch: 3,
    });
  });

  it.each(['0', '-1', '1.5', 'abc'])('refuse une durée invalide : %s', (value) => {
    expect(() => readMessagingConfig({ OUTBOX_RETRY_DELAY_MS: value })).toThrow(
      'OUTBOX_RETRY_DELAY_MS',
    );
  });
});
