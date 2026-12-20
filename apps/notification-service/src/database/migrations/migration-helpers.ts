import type { QueryRunner } from 'typeorm';

/** Nom qualifié dans le schéma configuré (« notification » par défaut). */
export function qualified(queryRunner: QueryRunner, name: string): string {
  const { schema } = queryRunner.connection.options as { schema?: string };
  return `"${schema ?? 'notification'}"."${name}"`;
}
