import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import { Email } from '../emails/email.entity';
import { EmailRelay } from '../emails/email-relay.service';
import { emailContent, type NotificationContent } from './messages';
import { Notification } from './notification.entity';
import { ProcessedEvent } from './processed-event.entity';

/** Acheteur à prévenir, avec les canaux qu'il a choisis pour ce type de notification. */
export interface Recipient {
  userId: string;
  emailAddress: string | null;
  inApp: boolean;
  email: boolean;
}

export type NotifyOutcome =
  'already-processed' | { readonly notifications: number; readonly emails: number };

/** Lignes par INSERT : PostgreSQL accepte au plus 65 535 paramètres par requête. */
const INSERT_BATCH_SIZE = 1_000;

/**
 * Notifie les acheteurs concernés par un événement. Dans une même transaction : l'événement est
 * marqué comme traité (une nouvelle livraison est sans effet), et les notifications et les emails
 * à envoyer sont enregistrés. Les emails partent ensuite, par EmailRelay : une panne SMTP ne
 * bloque ni ne rejoue la consommation.
 */
@Injectable()
export class NotifierService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly emails: EmailRelay,
  ) {}

  async notify(
    eventId: string,
    content: NotificationContent,
    findRecipients: (manager: EntityManager) => Promise<Recipient[]>,
  ): Promise<NotifyOutcome> {
    const outcome = await this.dataSource.transaction(async (manager): Promise<NotifyOutcome> => {
      const inserted = await manager
        .createQueryBuilder()
        .insert()
        .into(ProcessedEvent)
        .values({ eventId })
        .orIgnore()
        .returning('event_id')
        .execute();
      if ((inserted.raw as unknown[]).length === 0) {
        return 'already-processed';
      }

      const recipients = await findRecipients(manager);
      const notifications = recipients
        .filter(({ inApp }) => inApp)
        .map(({ userId }) => ({ id: randomUUID(), eventId, userId, ...content }));
      const emails = recipients.flatMap(({ userId, email, emailAddress }) =>
        email && emailAddress
          ? [
              {
                id: randomUUID(),
                eventId,
                userId,
                recipient: emailAddress,
                ...emailContent(content),
              },
            ]
          : [],
      );
      for (const batch of batches(notifications)) {
        await manager.insert(Notification, batch);
      }
      for (const batch of batches(emails)) {
        await manager.insert(Email, batch);
      }
      return { notifications: notifications.length, emails: emails.length };
    });

    if (outcome !== 'already-processed' && outcome.emails > 0) {
      this.emails.notify();
    }
    return outcome;
  }
}

function batches<T>(rows: T[]): T[][] {
  return Array.from({ length: Math.ceil(rows.length / INSERT_BATCH_SIZE) }, (_, n) =>
    rows.slice(n * INSERT_BATCH_SIZE, (n + 1) * INSERT_BATCH_SIZE),
  );
}
