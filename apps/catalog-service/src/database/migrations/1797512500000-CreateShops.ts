import type { MigrationInterface, QueryRunner } from 'typeorm';
import { qualified } from './migration-helpers';

/** US-05 (COL-13) : boutiques des vendeurs (plusieurs par vendeur, noms uniques par vendeur). */
export class CreateShops1797512500000 implements MigrationInterface {
  name = 'CreateShops1797512500000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const shops = qualified(queryRunner, 'shops');
    await queryRunner.query(
      `CREATE TABLE ${shops} (
        "id" uuid NOT NULL,
        "seller_id" character varying(64) NOT NULL,
        "name" character varying(100) NOT NULL,
        "description" text,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "pk_shops" PRIMARY KEY ("id")
      )`,
    );
    // Index unique (seller_id, name) : sert aussi à la recherche des boutiques d'un vendeur.
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_shops_seller_name" ON ${shops} ("seller_id", "name")`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE ${qualified(queryRunner, 'shops')}`);
  }
}
