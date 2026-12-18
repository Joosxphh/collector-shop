import type { MigrationInterface, QueryRunner } from 'typeorm';
import { qualified } from './migration-helpers';

/** COL-15 : trace de la décision de modération (date, modérateur, motif de rejet). */
export class AddArticleModeration1797700000000 implements MigrationInterface {
  name = 'AddArticleModeration1797700000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE ${qualified(queryRunner, 'articles')}
        ADD "moderated_at" TIMESTAMP WITH TIME ZONE,
        ADD "moderator_id" character varying(64),
        ADD "rejection_reason" text`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE ${qualified(queryRunner, 'articles')}
        DROP COLUMN "rejection_reason",
        DROP COLUMN "moderator_id",
        DROP COLUMN "moderated_at"`,
    );
  }
}
