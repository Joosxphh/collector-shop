import type { QueryRunner } from 'typeorm';

/** Nom qualifié dans le schéma configuré (« moderation » par défaut). */
export function qualified(queryRunner: QueryRunner, name: string): string {
  const { schema } = queryRunner.connection.options as { schema?: string };
  return `"${schema ?? 'moderation'}"."${name}"`;
}
