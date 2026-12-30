import { QueryFailedError, QueryRunnerAlreadyReleasedError } from 'typeorm';
import { DatabaseTimeoutError, isDatabaseUnavailable } from './database-unavailable';

const withCode = (code: string) => Object.assign(new Error('détail'), { code });
const failedQuery = (cause: Error) => new QueryFailedError('SELECT 1', [], cause);

describe('isDatabaseUnavailable', () => {
  it.each([
    ['délai dépassé', failedQuery(new DatabaseTimeoutError())],
    ['connexion perdue', failedQuery(new Error('Connection terminated unexpectedly'))],
    ['connexion perdue entre deux requêtes', new QueryRunnerAlreadyReleasedError()],
    ['pool saturé', new Error('timeout exceeded when trying to connect')],
    ['ouverture trop lente', new Error('Connection terminated due to connection timeout')],
    ['serveur injoignable', withCode('ECONNREFUSED')],
    ['serveur en cours d’arrêt', failedQuery(withCode('57P01'))],
    ['trop de connexions', withCode('53300')],
  ])('vrai : %s', (_case, error) => expect(isDatabaseUnavailable(error)).toBe(true));

  it.each([
    ['contrainte d’unicité', failedQuery(withCode('23505'))],
    ['requête invalide', failedQuery(withCode('42601'))],
    ['erreur du service', new Error('Boutique introuvable')],
    ['valeur quelconque', 'Connection terminated'],
  ])('faux : %s', (_case, error) => expect(isDatabaseUnavailable(error)).toBe(false));
});
