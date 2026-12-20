import type { MigrationInterface, QueryRunner } from 'typeorm';
import { qualified } from './migration-helpers';

/** US-09 (COL-17) : changements de prix analysés, et alertes de fraude qui en découlent. */
export class CreatePriceChanges1797900000000 implements MigrationInterface {
  name = 'CreatePriceChanges1797900000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const changes = qualified(queryRunner, 'price_changes');
    const alerts = qualified(queryRunner, 'fraud_alerts');

    await queryRunner.query(
      `CREATE TABLE ${changes} (
        "event_id" uuid NOT NULL,
        "article_id" uuid NOT NULL,
        "seller_id" character varying(64) NOT NULL,
        "previous_price_cents" integer NOT NULL,
        "new_price_cents" integer NOT NULL,
        "suspicious" boolean NOT NULL,
        "changed_at" TIMESTAMP WITH TIME ZONE NOT NULL,
        "analysed_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "pk_price_changes" PRIMARY KEY ("event_id")
      )`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_price_changes_article" ON ${changes} ("article_id", "changed_at")`,
    );
    await queryRunner.query(
      `ALTER TABLE ${alerts}
        ALTER COLUMN "decision_event_id" DROP NOT NULL,
        ADD "price_change_event_id" uuid,
        ADD CONSTRAINT "ck_fraud_alerts_origin"
          CHECK (num_nonnulls("decision_event_id", "price_change_event_id") = 1),
        ADD CONSTRAINT "fk_fraud_alerts_price_change" FOREIGN KEY ("price_change_event_id")
          REFERENCES ${changes}("event_id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  /** Les alertes nées d'un changement de prix n'ont pas d'équivalent avant cette migration. */
  async down(queryRunner: QueryRunner): Promise<void> {
    const alerts = qualified(queryRunner, 'fraud_alerts');
    await queryRunner.query(`DELETE FROM ${alerts} WHERE "decision_event_id" IS NULL`);
    await queryRunner.query(
      `ALTER TABLE ${alerts}
        DROP CONSTRAINT "fk_fraud_alerts_price_change",
        DROP CONSTRAINT "ck_fraud_alerts_origin",
        DROP COLUMN "price_change_event_id",
        ALTER COLUMN "decision_event_id" SET NOT NULL`,
    );
    await queryRunner.query(`DROP TABLE ${qualified(queryRunner, 'price_changes')}`);
  }
}
