import { Logger } from '@nestjs/common';
import { type ChannelModel, connect } from 'amqplib';

/** Initialisation rejouée à chaque (re)connexion : déclaration des files, consommateurs. */
export type ConnectionSetup = (connection: ChannelModel) => Promise<void>;

/**
 * Connexion AMQP partagée par le service.
 *
 * - Ouverte à la demande (get), par exemple par le relais de l'outbox.
 * - Dès qu'une initialisation est enregistrée (onConnect, cas d'un consommateur), la
 *   connexion est maintenue : en cas de perte, elle est rouverte après reconnectDelayMs et
 *   les initialisations sont rejouées.
 */
export class AmqpConnection {
  private readonly logger = new Logger(AmqpConnection.name);
  private readonly setups: ConnectionSetup[] = [];
  private current?: ChannelModel;
  private connecting?: Promise<ChannelModel>;
  private reconnectTimer?: NodeJS.Timeout;
  private closing = false;

  constructor(
    private readonly url: string,
    private readonly reconnectDelayMs: number,
  ) {}

  get connected(): boolean {
    return this.current !== undefined;
  }

  /** Connexion courante, ouverte si besoin ; lève une erreur si le broker est injoignable. */
  get(): Promise<ChannelModel> {
    if (this.closing) {
      return Promise.reject(new Error('Connexion RabbitMQ fermée'));
    }
    if (this.current) {
      return Promise.resolve(this.current);
    }
    this.connecting ??= this.open().finally(() => {
      this.connecting = undefined;
    });
    return this.connecting;
  }

  /** Enregistre une initialisation et maintient la connexion ouverte. */
  async onConnect(setup: ConnectionSetup): Promise<void> {
    this.setups.push(setup);
    if (this.current) {
      await setup(this.current);
    } else {
      this.ensureConnected();
    }
  }

  async close(): Promise<void> {
    this.closing = true;
    clearTimeout(this.reconnectTimer);
    await this.current?.close().catch(() => undefined);
    this.current = undefined;
  }

  private ensureConnected(): void {
    this.get().catch((error: unknown) => {
      this.logger.warn(`RabbitMQ injoignable (${String(error)}) : nouvel essai planifié`);
      this.scheduleReconnect();
    });
  }

  private scheduleReconnect(): void {
    if (this.closing || this.reconnectTimer || this.setups.length === 0) {
      return;
    }
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      this.ensureConnected();
    }, this.reconnectDelayMs);
  }

  private async open(): Promise<ChannelModel> {
    const connection = await connect(this.url);
    connection.on('error', (error: Error) => {
      this.logger.error(`Connexion RabbitMQ en erreur : ${error.message}`);
    });
    connection.on('close', () => {
      if (this.current === connection) {
        this.current = undefined;
        if (!this.closing) {
          this.logger.warn('Connexion RabbitMQ perdue');
          this.scheduleReconnect();
        }
      }
    });
    try {
      for (const setup of this.setups) {
        await setup(connection);
      }
    } catch (error) {
      await connection.close().catch(() => undefined);
      throw error;
    }
    this.current = connection;
    this.logger.log('Connecté à RabbitMQ');
    return connection;
  }
}
