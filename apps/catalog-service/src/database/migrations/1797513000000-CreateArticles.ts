import type { MigrationInterface, QueryRunner } from 'typeorm';
import { qualified } from './migration-helpers';

/**
 * US-04 (COL-12) : articles et historique des prix. Montants en centimes (integer),
 * statut sous forme de type énuméré PostgreSQL.
 */
export class CreateArticles1797513000000 implements MigrationInterface {
  name = 'CreateArticles1797513000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const status = qualified(queryRunner, 'article_status');
    const articles = qualified(queryRunner, 'articles');
    const priceHistory = qualified(queryRunner, 'price_history');

    await queryRunner.query(
      `CREATE TYPE ${status} AS ENUM('SOUMIS', 'EN_REVUE', 'PUBLIE', 'REJETE')`,
    );
    await queryRunner.query(
      `CREATE TABLE ${articles} (
        "id" uuid NOT NULL,
        "shop_id" uuid NOT NULL,
        "seller_id" character varying(64) NOT NULL,
        "category_id" uuid NOT NULL,
        "title" character varying(120) NOT NULL,
        "description" text NOT NULL,
        "price_cents" integer NOT NULL,
        "shipping_cents" integer NOT NULL,
        "photo_urls" text array NOT NULL,
        "status" ${status} NOT NULL DEFAULT 'SOUMIS',
        "published_at" TIMESTAMP WITH TIME ZONE,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "ck_articles_price_positive" CHECK ("price_cents" > 0),
        CONSTRAINT "ck_articles_shipping_not_negative" CHECK ("shipping_cents" >= 0),
        CONSTRAINT "ck_articles_has_photo" CHECK (cardinality("photo_urls") >= 1),
        CONSTRAINT "pk_articles" PRIMARY KEY ("id")
      )`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_articles_status_category" ON ${articles} ("status", "category_id")`,
    );
    await queryRunner.query(`CREATE INDEX "idx_articles_shop" ON ${articles} ("shop_id")`);
    await queryRunner.query(
      `ALTER TABLE ${articles} ADD CONSTRAINT "fk_articles_shop" FOREIGN KEY ("shop_id")
        REFERENCES ${qualified(queryRunner, 'shops')}("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE ${articles} ADD CONSTRAINT "fk_articles_category" FOREIGN KEY ("category_id")
        REFERENCES ${qualified(queryRunner, 'categories')}("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );

    await queryRunner.query(
      `CREATE TABLE ${priceHistory} (
        "id" uuid NOT NULL,
        "article_id" uuid NOT NULL,
        "price_cents" integer NOT NULL,
        "shipping_cents" integer NOT NULL,
        "changed_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "pk_price_history" PRIMARY KEY ("id")
      )`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_price_history_article" ON ${priceHistory} ("article_id", "changed_at")`,
    );
    await queryRunner.query(
      `ALTER TABLE ${priceHistory} ADD CONSTRAINT "fk_price_history_article" FOREIGN KEY ("article_id")
        REFERENCES ${articles}("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE ${qualified(queryRunner, 'price_history')}`);
    await queryRunner.query(`DROP TABLE ${qualified(queryRunner, 'articles')}`);
    await queryRunner.query(`DROP TYPE ${qualified(queryRunner, 'article_status')}`);
  }
}
