import { positiveInt } from '@collector/messaging';

export interface EmailConfig {
  /** Serveur SMTP ; absent, aucun email ne part et ils restent en attente en base. */
  host?: string;
  port: number;
  from: string;
  /** Intervalle de scrutation des emails en attente. */
  pollIntervalMs: number;
  /** Délai avant le deuxième essai, doublé à chaque échec (15 minutes au plus). */
  retryDelayMs: number;
  maxAttempts: number;
}

export function readEmailConfig(env: NodeJS.ProcessEnv = process.env): EmailConfig {
  return {
    host: env.SMTP_HOST || undefined,
    port: positiveInt(env.SMTP_PORT, 1025, 'SMTP_PORT'),
    from: env.EMAIL_FROM || 'Collector.shop <notifications@collector.test>',
    pollIntervalMs: positiveInt(env.EMAIL_POLL_INTERVAL_MS, 5_000, 'EMAIL_POLL_INTERVAL_MS'),
    retryDelayMs: positiveInt(env.EMAIL_RETRY_DELAY_MS, 5_000, 'EMAIL_RETRY_DELAY_MS'),
    // Environ 3 heures d'essais avec les délais par défaut.
    maxAttempts: positiveInt(env.EMAIL_MAX_ATTEMPTS, 20, 'EMAIL_MAX_ATTEMPTS'),
  };
}
