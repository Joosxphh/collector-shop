import { readEmailConfig } from './email.config';

describe('readEmailConfig', () => {
  it('n’envoie rien sans SMTP_HOST', () => {
    expect(readEmailConfig({})).toEqual({
      host: undefined,
      port: 1025,
      from: 'Collector.shop <notifications@collector.test>',
      pollIntervalMs: 5_000,
      retryDelayMs: 5_000,
      maxAttempts: 20,
    });
  });

  it('lit le serveur et l’expéditeur, et refuse un port invalide', () => {
    expect(
      readEmailConfig({ SMTP_HOST: 'smtp', SMTP_PORT: '2525', EMAIL_FROM: 'a@collector.test' }),
    ).toMatchObject({ host: 'smtp', port: 2525, from: 'a@collector.test' });
    expect(() => readEmailConfig({ SMTP_PORT: 'abc' })).toThrow('SMTP_PORT');
  });
});
