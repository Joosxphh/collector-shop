import type { MigrationInterface, QueryRunner } from 'typeorm';
import { qualified } from './migration-helpers';

/** US-10 (COL-18) : préférences de notification et centres d'intérêt des acheteurs. */
export class CreateSubscriptions1797900000000 implements MigrationInterface {
  name = 'CreateSubscriptions1797900000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const subscribers = qualified(queryRunner, 'subscribers');
    const interests = qualified(queryRunner, 'interests');

    await queryRunner.query(
      `CREATE TABLE ${subscribers} (
        "user_id" character varying(64) NOT NULL,
        "email_address" character varying(254),
        "new_article_in_app" boolean NOT NULL DEFAULT true,
        "new_article_email" boolean NOT NULL DEFAULT false,
        "price_change_in_app" boolean NOT NULL DEFAULT true,
        "price_change_email" boolean NOT NULL DEFAULT false,
        CONSTRAINT "pk_subscribers" PRIMARY KEY ("user_id")
      )`,
    );
    await queryRunner.query(
      `CREATE TABLE ${interests} (
        "category_id" uuid NOT NULL,
        "user_id" character varying(64) NOT NULL,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "pk_interests" PRIMARY KEY ("category_id", "user_id"),
        CONSTRAINT "fk_interests_subscriber" FOREIGN KEY ("user_id")
          REFERENCES ${subscribers}("user_id") ON DELETE CASCADE ON UPDATE NO ACTION
      )`,
    );
    await queryRunner.query(`CREATE INDEX "idx_interests_user" ON ${interests} ("user_id")`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE ${qualified(queryRunner, 'interests')}`);
    await queryRunner.query(`DROP TABLE ${qualified(queryRunner, 'subscribers')}`);
  }
}
