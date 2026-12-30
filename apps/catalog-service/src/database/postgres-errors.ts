import { QueryFailedError } from 'typeorm';

/** Code SQLSTATE de PostgreSQL pour une violation de contrainte d'unicité. */
const UNIQUE_VIOLATION = '23505';

/** Violation d'unicité ; constraint : seulement celle de cette contrainte ou de cet index. */
export function isUniqueViolation(error: unknown, constraint?: string): boolean {
  if (!(error instanceof QueryFailedError)) {
    return false;
  }
  const driverError = error.driverError as { code?: string; constraint?: string } | undefined;
  return (
    driverError?.code === UNIQUE_VIOLATION &&
    (constraint === undefined || driverError.constraint === constraint)
  );
}
