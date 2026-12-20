import type { MigrationInterface, QueryRunner } from 'typeorm';
import { qualified } from './migration-helpers';

/** US-12 (COL-20) : articles suivis par les acheteurs. */
export class CreateFollowedArticles1798100000000 implements MigrationInterface {
  name = 'CreateFollowedArticles1798100000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const followed = qualified(queryRunner, 'followed_articles');
    await queryRunner.query(
      `CREATE TABLE ${followed} (
        "article_id" uuid NOT NULL,
        "user_id" character varying(64) NOT NULL,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "pk_followed_articles" PRIMARY KEY ("article_id", "user_id"),
        CONSTRAINT "fk_followed_articles_subscriber" FOREIGN KEY ("user_id")
          REFERENCES ${qualified(queryRunner, 'subscribers')}("user_id")
          ON DELETE CASCADE ON UPDATE NO ACTION
      )`,
    );
    await queryRunner.query(`CREATE INDEX "idx_followed_articles_user" ON ${followed} ("user_id")`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE ${qualified(queryRunner, 'followed_articles')}`);
  }
}
