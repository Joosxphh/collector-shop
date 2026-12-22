import { isPermanent, retryDelay } from './email-relay.service';

describe('isPermanent', () => {
  it.each([
    ['destinataire refusé (550)', { code: 'EENVELOPE', responseCode: 550 }, true],
    ['message refusé (554)', { code: 'EMESSAGE', responseCode: 554 }, true],
    ['boîte momentanément indisponible (451)', { code: 'EENVELOPE', responseCode: 451 }, false],
    ['serveur injoignable', { code: 'ECONNREFUSED' }, false],
    ['authentification refusée (535)', { code: 'EAUTH', responseCode: 535 }, false],
    ['erreur sans code', new Error('inconnue'), false],
  ])('%s', (_case, error, permanent) => {
    expect(isPermanent(error)).toBe(permanent);
  });
});

it('retryDelay double le délai à chaque échec, jusqu’à 15 minutes', () => {
  expect([1, 2, 3, 8, 9, 20].map((attempts) => retryDelay(attempts, 5_000))).toEqual([
    5_000, 10_000, 20_000, 640_000, 900_000, 900_000,
  ]);
});
