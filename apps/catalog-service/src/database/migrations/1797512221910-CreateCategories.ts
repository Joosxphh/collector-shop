import type { MigrationInterface, QueryRunner } from 'typeorm';
import { qualified } from './migration-helpers';

/** US-03 (COL-11) : catégories du catalogue. */
export class CreateCategories1797512221910 implements MigrationInterface {
  name = 'CreateCategories1797512221910';

  async up(queryRunner: QueryRunner): Promise<void> {
    const categories = qualified(queryRunner, 'categories');
    await queryRunner.query(
      `CREATE TABLE ${categories} (
        "id" uuid NOT NULL,
        "name" character varying(100) NOT NULL,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "pk_categories" PRIMARY KEY ("id")
      )`,
    );
    await queryRunner.query(`CREATE UNIQUE INDEX "uq_categories_name" ON ${categories} ("name")`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE ${qualified(queryRunner, 'categories')}`);
  }
}
