import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';

/** Même image que docker-compose.yml. */
const MAILPIT_IMAGE = 'axllent/mailpit:v1.35.1';

export interface ReceivedEmail {
  to: string[];
  subject: string;
  messageId: string;
}

interface MailpitMessage {
  To: { Address: string }[];
  Subject: string;
  MessageID: string;
}

/** Serveur SMTP jetable : les emails reçus se lisent par son API. */
export class Mailpit {
  private constructor(private readonly container: StartedTestContainer) {}

  static async start(): Promise<Mailpit> {
    const container = await new GenericContainer(MAILPIT_IMAGE)
      .withEnvironment({ MP_ENABLE_CHAOS: 'true' })
      .withExposedPorts(1025, 8025)
      .withWaitStrategy(Wait.forHttp('/readyz', 8025))
      .start();
    return new Mailpit(container);
  }

  get smtp(): { host: string; port: number } {
    return { host: this.container.getHost(), port: this.container.getMappedPort(1025) };
  }

  /** Adresse SMTP vue des autres conteneurs (Toxiproxy). */
  get address(): string {
    return `${this.container.getIpAddress('bridge')}:1025`;
  }

  async received(): Promise<ReceivedEmail[]> {
    const { messages } = (await (await this.api('/messages')).json()) as {
      messages: MailpitMessage[];
    };
    return messages.map(({ To, Subject, MessageID }) => ({
      to: To.map(({ Address }) => Address),
      subject: Subject,
      messageId: MessageID,
    }));
  }

  /** Répond à chaque destinataire par ce code d'erreur SMTP ; null : fonctionnement normal. */
  async rejectRecipients(errorCode: number | null): Promise<void> {
    await this.api('/chaos', {
      method: 'PUT',
      body: JSON.stringify(
        errorCode ? { Recipient: { ErrorCode: errorCode, Probability: 100 } } : {},
      ),
    });
  }

  async reset(): Promise<void> {
    await this.rejectRecipients(null);
    await this.api('/messages', { method: 'DELETE' });
  }

  async stop(): Promise<void> {
    await this.container.stop();
  }

  private async api(path: string, init?: RequestInit): Promise<Response> {
    const url = `http://${this.container.getHost()}:${this.container.getMappedPort(8025)}/api/v1${path}`;
    const response = await fetch(url, init);
    if (!response.ok) {
      throw new Error(`Mailpit ${path} : ${response.status} ${await response.text()}`);
    }
    return response;
  }
}
