import type { MigrationInterface, QueryRunner } from 'typeorm';
import { qualified } from './migration-helpers';

/** US-02 (COL-10) : acceptations de la charte vendeur particulier. */
export class SellerCharters1797900000000 implements MigrationInterface {
  name = 'SellerCharters1797900000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE ${qualified(queryRunner, 'seller_charters')} (
        "user_id" character varying(64) NOT NULL,
        "charter_version" character varying(32) NOT NULL,
        "accepted_at" TIMESTAMP WITH TIME ZONE NOT NULL,
        CONSTRAINT "pk_seller_charters" PRIMARY KEY ("user_id")
      )`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE ${qualified(queryRunner, 'seller_charters')}`);
  }
}
