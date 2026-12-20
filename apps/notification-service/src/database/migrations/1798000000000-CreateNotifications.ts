import type { MigrationInterface, QueryRunner } from 'typeorm';
import { qualified } from './migration-helpers';

/** US-11 (COL-19) : notifications, emails à envoyer et événements déjà traités. */
export class CreateNotifications1798000000000 implements MigrationInterface {
  name = 'CreateNotifications1798000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const notifications = qualified(queryRunner, 'notifications');
    const emails = qualified(queryRunner, 'emails');

    await queryRunner.query(
      `CREATE TABLE ${qualified(queryRunner, 'processed_events')} (
        "event_id" uuid NOT NULL,
        "processed_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "pk_processed_events" PRIMARY KEY ("event_id")
      )`,
    );
    await queryRunner.query(
      `CREATE TABLE ${notifications} (
        "id" uuid NOT NULL,
        "event_id" uuid NOT NULL,
        "user_id" character varying(64) NOT NULL,
        "type" character varying(32) NOT NULL,
        "article_id" uuid NOT NULL,
        "article_title" text NOT NULL,
        "message" text NOT NULL,
        "read_at" TIMESTAMP WITH TIME ZONE,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "pk_notifications" PRIMARY KEY ("id")
      )`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_notifications_event_user" ON ${notifications} ("event_id", "user_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_notifications_user" ON ${notifications} ("user_id", "created_at")`,
    );
    await queryRunner.query(
      `CREATE TABLE ${emails} (
        "id" uuid NOT NULL,
        "event_id" uuid NOT NULL,
        "user_id" character varying(64) NOT NULL,
        "recipient" character varying(254) NOT NULL,
        "subject" text NOT NULL,
        "body" text NOT NULL,
        "status" character varying(16) NOT NULL DEFAULT 'EN_ATTENTE',
        "attempts" integer NOT NULL DEFAULT 0,
        "next_attempt_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "last_error" text,
        "sent_at" TIMESTAMP WITH TIME ZONE,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "pk_emails" PRIMARY KEY ("id")
      )`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_emails_event_user" ON ${emails} ("event_id", "user_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_emails_pending" ON ${emails} ("next_attempt_at")
        WHERE "status" = 'EN_ATTENTE'`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of ['emails', 'notifications', 'processed_events']) {
      await queryRunner.query(`DROP TABLE ${qualified(queryRunner, table)}`);
    }
  }
}
