import type { QueryRunner } from 'typeorm';

/** Nom qualifié d'une table dans le schéma configuré (« catalog » par défaut). */
export function qualified(queryRunner: QueryRunner, table: string): string {
  const { schema } = queryRunner.connection.options as { schema?: string };
  return `"${schema ?? 'catalog'}"."${table}"`;
}
