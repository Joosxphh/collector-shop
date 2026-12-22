import { EVENTS_EXCHANGE } from '@collector/contracts';

export interface MessagingConfig {
  /** URL AMQP ; absente, la messagerie est désactivée (les événements restent dans l'outbox). */
  url?: string;
  exchange: string;
  /** Délai entre deux tentatives de reconnexion au broker. */
  reconnectDelayMs: number;
  /** Relais de l'outbox : intervalle de scrutation, délai après un échec, taille de lot. */
  outboxPollIntervalMs: number;
  outboxRetryDelayMs: number;
  outboxBatchSize: number;
  /** Consommateurs : messages non acquittés par canal, délai avant de remettre un message en file. */
  consumerPrefetch: number;
  consumerRetryDelayMs: number;
}

/** Entier strictement positif lu dans l'environnement, ou valeur par défaut. */
export function positiveInt(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined || value === '') {
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} doit être un entier strictement positif (reçu : ${value})`);
  }
  return parsed;
}

export function readMessagingConfig(env: NodeJS.ProcessEnv = process.env): MessagingConfig {
  return {
    url: env.RABBITMQ_URL || undefined,
    exchange: env.RABBITMQ_EXCHANGE || EVENTS_EXCHANGE,
    reconnectDelayMs: positiveInt(env.AMQP_RECONNECT_DELAY_MS, 2_000, 'AMQP_RECONNECT_DELAY_MS'),
    outboxPollIntervalMs: positiveInt(
      env.OUTBOX_POLL_INTERVAL_MS,
      1_000,
      'OUTBOX_POLL_INTERVAL_MS',
    ),
    outboxRetryDelayMs: positiveInt(env.OUTBOX_RETRY_DELAY_MS, 5_000, 'OUTBOX_RETRY_DELAY_MS'),
    outboxBatchSize: positiveInt(env.OUTBOX_BATCH_SIZE, 50, 'OUTBOX_BATCH_SIZE'),
    consumerPrefetch: positiveInt(env.CONSUMER_PREFETCH, 10, 'CONSUMER_PREFETCH'),
    consumerRetryDelayMs: positiveInt(
      env.CONSUMER_RETRY_DELAY_MS,
      1_000,
      'CONSUMER_RETRY_DELAY_MS',
    ),
  };
}
