import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';
import { DataSource, LessThanOrEqual } from 'typeorm';
import { readEmailConfig } from './email.config';
import { Email, EmailStatus } from './email.entity';

const MAX_RETRY_DELAY_MS = 15 * 60_000;

/**
 * Envoie les emails en attente, un par un, hors de la consommation des messages.
 *
 * - Email verrouillé pendant l'envoi (FOR UPDATE SKIP LOCKED) : plusieurs réplicas peuvent
 *   tourner sans l'envoyer deux fois en parallèle.
 * - Envoi au moins une fois : si le service s'arrête entre l'envoi et l'enregistrement, l'email
 *   repart avec le même Message-ID, ce qui permet à la messagerie d'écarter le doublon.
 * - Échec passager (serveur injoignable, code 4xx) : nouvel essai, délai doublé à chaque fois.
 *   Refus définitif (code 5xx) ou dernier essai : statut ECHEC, l'email reste en base.
 */
@Injectable()
export class EmailRelay implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(EmailRelay.name);
  private readonly config = readEmailConfig();
  private readonly transport?: Transporter;
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private notified = false;
  private stopped = false;

  constructor(private readonly dataSource: DataSource) {
    const { host, port } = this.config;
    if (host) {
      this.transport = createTransport({
        host,
        port,
        connectionTimeout: 5_000,
        greetingTimeout: 5_000,
        socketTimeout: 10_000,
      });
    }
  }

  onApplicationBootstrap(): void {
    if (this.transport) {
      this.timer = setInterval(() => this.notify(), this.config.pollIntervalMs);
      this.notify();
    } else {
      this.logger.warn('SMTP_HOST absente : les emails restent en attente');
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    clearInterval(this.timer);
    await this.running;
    this.transport?.close();
  }

  /** Signale des emails à envoyer : ils partent sans attendre la scrutation. */
  notify(): void {
    this.notified = true;
    if (this.transport && !this.running && !this.stopped) {
      this.running = this.run(this.transport).finally(() => {
        this.running = undefined;
      });
    }
  }

  private async run(transport: Transporter): Promise<void> {
    try {
      while (this.notified && !this.stopped) {
        this.notified = false;
        while (!this.stopped && (await this.sendNext(transport)));
      }
    } catch (error) {
      // Base indisponible, par exemple : la prochaine scrutation reprendra.
      this.logger.error(`Envoi des emails en échec : ${String(error)}`);
    }
  }

  /** Envoie le plus ancien email dû ; false s'il n'y en a pas. */
  private sendNext(transport: Transporter): Promise<boolean> {
    return this.dataSource.transaction(async (manager) => {
      const email = await manager.findOne(Email, {
        where: { status: EmailStatus.EN_ATTENTE, nextAttemptAt: LessThanOrEqual(new Date()) },
        order: { nextAttemptAt: 'ASC' },
        lock: { mode: 'pessimistic_write', onLocked: 'skip_locked' },
      });
      if (!email) {
        return false;
      }
      const attempts = email.attempts + 1;
      const error = await transport
        .sendMail({
          messageId: `<${email.id}@collector.shop>`,
          from: this.config.from,
          to: email.recipient,
          subject: email.subject,
          text: email.body,
        })
        .then(
          () => undefined,
          (cause: unknown) => cause ?? new Error('échec sans détail'),
        );
      if (error === undefined) {
        await manager.update(Email, email.id, {
          status: EmailStatus.ENVOYE,
          attempts,
          sentAt: new Date(),
          lastError: null,
        });
        return true;
      }

      const abandoned = isPermanent(error) || attempts >= this.config.maxAttempts;
      await manager.update(Email, email.id, {
        status: abandoned ? EmailStatus.ECHEC : EmailStatus.EN_ATTENTE,
        attempts,
        nextAttemptAt: new Date(Date.now() + retryDelay(attempts, this.config.retryDelayMs)),
        lastError: String(error).slice(0, 1_000),
      });
      // Ni adresse ni contenu dans les journaux : l'identifiant suffit à retrouver l'email.
      const next = abandoned ? 'abandonné' : 'nouvel essai planifié';
      this.logger.warn(`Email ${email.id} non envoyé (essai ${attempts}) : ${next}`);
      return true;
    });
  }
}

/**
 * Destinataire ou message refusé par un code SMTP 5xx : un nouvel essai donnerait le même
 * résultat. Une erreur de connexion ou d'authentification reste passagère, elle vient du serveur.
 */
export function isPermanent(error: unknown): boolean {
  const { code, responseCode } = error as { code?: unknown; responseCode?: unknown };
  return (code === 'EENVELOPE' || code === 'EMESSAGE') && Number(responseCode) >= 500;
}

export function retryDelay(attempts: number, baseMs: number): number {
  return Math.min(baseMs * 2 ** (attempts - 1), MAX_RETRY_DELAY_MS);
}
