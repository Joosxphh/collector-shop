import { QueryFailedError } from 'typeorm';

/** Code SQLSTATE de PostgreSQL pour une violation de contrainte d'unicité. */
const UNIQUE_VIOLATION = '23505';

export function isUniqueViolation(error: unknown): boolean {
  if (!(error instanceof QueryFailedError)) {
    return false;
  }
  const driverError = error.driverError as { code?: string } | undefined;
  return driverError?.code === UNIQUE_VIOLATION;
}
