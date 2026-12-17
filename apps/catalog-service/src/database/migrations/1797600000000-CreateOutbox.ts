import type { MigrationInterface, QueryRunner } from 'typeorm';
import { qualified } from './migration-helpers';

/** ADR 0012 (COL-14) : outbox des événements à publier sur RabbitMQ. */
export class CreateOutbox1797600000000 implements MigrationInterface {
  name = 'CreateOutbox1797600000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const outbox = qualified(queryRunner, 'outbox_events');
    await queryRunner.query(
      `CREATE TABLE ${outbox} (
        "id" uuid NOT NULL,
        "type" character varying(64) NOT NULL,
        "envelope" jsonb NOT NULL,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "published_at" TIMESTAMP WITH TIME ZONE,
        "attempts" integer NOT NULL DEFAULT 0,
        "last_error" text,
        CONSTRAINT "pk_outbox_events" PRIMARY KEY ("id")
      )`,
    );
    // Index partiel : le relais ne parcourt que les événements en attente.
    await queryRunner.query(
      `CREATE INDEX "idx_outbox_events_pending" ON ${outbox} ("created_at") WHERE "published_at" IS NULL`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE ${qualified(queryRunner, 'outbox_events')}`);
  }
}
