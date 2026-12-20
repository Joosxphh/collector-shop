import type { MigrationInterface, QueryRunner } from 'typeorm';
import { qualified } from './migration-helpers';

/** US-07 (COL-15) : un rejet peut avoir plusieurs motifs (text -> text[]). */
export class RejectionReasons1797800000000 implements MigrationInterface {
  name = 'RejectionReasons1797800000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const articles = qualified(queryRunner, 'articles');
    await queryRunner.query(
      `ALTER TABLE ${articles} RENAME COLUMN "rejection_reason" TO "rejection_reasons"`,
    );
    await queryRunner.query(
      `ALTER TABLE ${articles} ALTER COLUMN "rejection_reasons" TYPE text[]
        USING CASE WHEN "rejection_reasons" IS NULL THEN NULL ELSE ARRAY["rejection_reasons"] END`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const articles = qualified(queryRunner, 'articles');
    await queryRunner.query(
      `ALTER TABLE ${articles} ALTER COLUMN "rejection_reasons" TYPE text
        USING array_to_string("rejection_reasons", ', ')`,
    );
    await queryRunner.query(
      `ALTER TABLE ${articles} RENAME COLUMN "rejection_reasons" TO "rejection_reason"`,
    );
  }
}
