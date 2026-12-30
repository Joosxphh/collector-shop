import type { MigrationInterface, QueryRunner } from 'typeorm';
import { qualified } from './migration-helpers';

/**
 * COL-35 : clé d'idempotence d'une soumission. Index partiel : les articles sans clé (soumis
 * avant cette migration, ou par un client qui n'en envoie pas) ne sont pas concernés.
 */
export class ArticleIdempotencyKey1798200000000 implements MigrationInterface {
  name = 'ArticleIdempotencyKey1798200000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const articles = qualified(queryRunner, 'articles');
    await queryRunner.query(`ALTER TABLE ${articles} ADD "idempotency_key" character varying(64)`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_articles_idempotency_key" ON ${articles}
        ("seller_id", "idempotency_key") WHERE "idempotency_key" IS NOT NULL`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX ${qualified(queryRunner, 'uq_articles_idempotency_key')}`);
    await queryRunner.query(
      `ALTER TABLE ${qualified(queryRunner, 'articles')} DROP COLUMN "idempotency_key"`,
    );
  }
}
