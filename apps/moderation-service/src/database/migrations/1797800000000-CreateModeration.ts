import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Nom qualifié dans le schéma configuré (« moderation » par défaut). */
function qualified(queryRunner: QueryRunner, name: string): string {
  const { schema } = queryRunner.connection.options as { schema?: string };
  return `"${schema ?? 'moderation'}"."${name}"`;
}

/** US-07 (COL-15) : décisions, alertes de fraude, prix observés et outbox (ADR 0012). */
export class CreateModeration1797800000000 implements MigrationInterface {
  name = 'CreateModeration1797800000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const outcome = qualified(queryRunner, 'moderation_outcome');
    const decisions = qualified(queryRunner, 'decisions');
    const alerts = qualified(queryRunner, 'fraud_alerts');
    const prices = qualified(queryRunner, 'observed_prices');
    const outbox = qualified(queryRunner, 'outbox_events');

    await queryRunner.query(`CREATE TYPE ${outcome} AS ENUM('APPROUVE', 'REJETE', 'EN_REVUE')`);
    await queryRunner.query(
      `CREATE TABLE ${decisions} (
        "event_id" uuid NOT NULL,
        "article_id" uuid NOT NULL,
        "seller_id" character varying(64) NOT NULL,
        "category_id" uuid NOT NULL,
        "outcome" ${outcome} NOT NULL,
        "reasons" text array NOT NULL,
        "price_cents" integer NOT NULL,
        "median_cents" double precision,
        "decided_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "pk_decisions" PRIMARY KEY ("event_id")
      )`,
    );
    await queryRunner.query(`CREATE INDEX "idx_decisions_article" ON ${decisions} ("article_id")`);
    await queryRunner.query(
      `CREATE TABLE ${alerts} (
        "id" uuid NOT NULL,
        "decision_event_id" uuid NOT NULL,
        "article_id" uuid NOT NULL,
        "seller_id" character varying(64) NOT NULL,
        "reason" character varying(64) NOT NULL,
        "severity" character varying(16) NOT NULL,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "pk_fraud_alerts" PRIMARY KEY ("id"),
        CONSTRAINT "fk_fraud_alerts_decision" FOREIGN KEY ("decision_event_id")
          REFERENCES ${decisions}("event_id") ON DELETE CASCADE ON UPDATE NO ACTION
      )`,
    );
    await queryRunner.query(`CREATE INDEX "idx_fraud_alerts_seller" ON ${alerts} ("seller_id")`);
    await queryRunner.query(
      `CREATE TABLE ${prices} (
        "article_id" uuid NOT NULL,
        "category_id" uuid NOT NULL,
        "price_cents" integer NOT NULL,
        "observed_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "ck_observed_prices_positive" CHECK ("price_cents" > 0),
        CONSTRAINT "pk_observed_prices" PRIMARY KEY ("article_id")
      )`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_observed_prices_category" ON ${prices} ("category_id", "price_cents")`,
    );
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
    await queryRunner.query(
      `CREATE INDEX "idx_outbox_events_pending" ON ${outbox} ("created_at") WHERE "published_at" IS NULL`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of ['outbox_events', 'observed_prices', 'fraud_alerts', 'decisions']) {
      await queryRunner.query(`DROP TABLE ${qualified(queryRunner, table)}`);
    }
    await queryRunner.query(`DROP TYPE ${qualified(queryRunner, 'moderation_outcome')}`);
  }
}
