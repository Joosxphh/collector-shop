import { type ArgumentsHost, Catch, Logger, ServiceUnavailableException } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { QueryFailedError, QueryRunnerAlreadyReleasedError } from 'typeorm';

/** Requête SQL interrompue par BoundedClient. */
export class DatabaseTimeoutError extends Error {
  override readonly name = 'DatabaseTimeoutError';

  constructor() {
    super('PostgreSQL ne répond pas dans le délai imparti');
  }
}

/** Seul texte que reçoit le client : rien sur la cause, qui va dans les journaux. */
export const UNAVAILABLE_MESSAGE =
  'Service momentanément indisponible. Réessayez dans quelques instants.';

/** Erreurs réseau de Node.js, et codes SQLSTATE d'un serveur qui n'accepte plus de travail. */
const UNAVAILABLE_CODE =
  /^(ECONNREFUSED|ECONNRESET|EPIPE|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|ENOTFOUND|EAI_AGAIN|08...|53300|57P0[1-5])$/;

/** Erreurs de pg et pg-pool sans code. */
const UNAVAILABLE_TEXT =
  /^(Connection terminated|timeout exceeded when trying to connect|Client has encountered a connection error)/;

/** PostgreSQL injoignable, muet ou trop lent ; faux pour une requête refusée (contrainte…). */
export function isDatabaseUnavailable(error: unknown): boolean {
  const cause = error instanceof QueryFailedError ? error.driverError : error;
  if (cause instanceof DatabaseTimeoutError || cause instanceof QueryRunnerAlreadyReleasedError) {
    return true;
  }
  if (!(cause instanceof Error)) {
    return false;
  }
  const { code } = cause as { code?: unknown };
  return typeof code === 'string'
    ? UNAVAILABLE_CODE.test(code)
    : UNAVAILABLE_TEXT.test(cause.message);
}

/** Répond 503 quand PostgreSQL est indisponible ; les autres erreurs suivent leur cours. */
@Catch()
export class DatabaseUnavailableFilter extends BaseExceptionFilter {
  private readonly logger = new Logger(DatabaseUnavailableFilter.name);

  override catch(exception: unknown, host: ArgumentsHost): void {
    if (!isDatabaseUnavailable(exception)) {
      super.catch(exception, host);
      return;
    }
    this.logger.error(`PostgreSQL indisponible : ${String(exception)}`);
    super.catch(new ServiceUnavailableException(UNAVAILABLE_MESSAGE), host);
  }
}
