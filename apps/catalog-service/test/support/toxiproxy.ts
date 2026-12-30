import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import type { INestApplication } from '@nestjs/common';
import {
  type CreatedProxy,
  type StartedToxiProxyContainer,
  ToxiProxyContainer,
} from '@testcontainers/toxiproxy';

const TOXIPROXY_IMAGE = 'ghcr.io/shopify/toxiproxy:2.12.0';
const MEASURES_DIR = path.resolve(__dirname, '../../../../reports/resilience');

/** Un client qui n'a rien reçu après ce délai abandonne : le test échoue sans rester bloqué. */
const CLIENT_TIMEOUT_MS = 12_000;

/** Lien réseau entre un service et une de ses dépendances, sur lequel des pannes sont injectées. */
export class FaultyLink {
  private readonly toxics: { remove(): Promise<unknown> }[] = [];

  constructor(private readonly proxy: CreatedProxy) {}

  get host(): string {
    return this.proxy.host;
  }

  get port(): number {
    return this.proxy.port;
  }

  /** Même URL, en passant par ce lien. */
  through(url: string): string {
    const proxied = new URL(url);
    proxied.hostname = this.host;
    proxied.port = String(this.port);
    return proxied.toString();
  }

  /** Coupure : toute connexion, ouverte ou nouvelle, est fermée par un RST. */
  cut(): Promise<void> {
    return this.add('reset_peer', { timeout: 0 });
  }

  /** Lenteur : chaque réponse de la dépendance est retardée. */
  slow(latency: number): Promise<void> {
    return this.add('latency', { latency, jitter: 0 });
  }

  /** Mutisme : la connexion reste ouverte, mais plus aucune réponse n'arrive. */
  mute(): Promise<void> {
    return this.add('timeout', { timeout: 0 });
  }

  /** Fin de la panne. Les connexions qui ont survécu restent ouvertes : au service de reprendre. */
  async heal(): Promise<void> {
    const toxics = this.toxics.splice(0);
    await Promise.all(toxics.map((toxic) => toxic.remove()));
  }

  /** Ferme toutes les connexions, puis en accepte de nouvelles. */
  async dropConnections(): Promise<void> {
    await this.proxy.setEnabled(false);
    await this.proxy.setEnabled(true);
  }

  private async add(
    type: 'reset_peer' | 'latency' | 'timeout',
    attributes: Record<string, number>,
  ): Promise<void> {
    const toxic = await this.proxy.instance.addToxic({
      name: type,
      type,
      stream: 'downstream',
      toxicity: 1,
      attributes,
    } as never);
    this.toxics.push(toxic);
  }
}

/** Toxiproxy jetable : un FaultyLink par dépendance du service testé. */
export class FaultInjector {
  private constructor(private readonly container: StartedToxiProxyContainer) {}

  static async start(): Promise<FaultInjector> {
    return new FaultInjector(await new ToxiProxyContainer(TOXIPROXY_IMAGE).start());
  }

  /** upstream : adresse de la dépendance sur le réseau Docker (ip:port). */
  async link(name: string, upstream: string): Promise<FaultyLink> {
    return new FaultyLink(await this.container.createProxy({ name, upstream }));
  }

  async stop(): Promise<void> {
    await this.container.stop();
  }
}

export interface TimedResponse {
  /** null : aucune réponse avant l'abandon du client. */
  status: number | null;
  ms: number;
  body: string;
}

/** Requête HTTP réelle, chronométrée. L'application doit écouter (app.listen(0)). */
export async function timedFetch(
  app: INestApplication,
  url: string,
  init: RequestInit = {},
): Promise<TimedResponse> {
  const { port } = app.getHttpServer().address() as { port: number };
  const start = performance.now();
  const elapsed = () => Math.round(performance.now() - start);
  try {
    const response = await fetch(`http://127.0.0.1:${port}${url}`, {
      ...init,
      signal: AbortSignal.timeout(CLIENT_TIMEOUT_MS),
    });
    const body = await response.text();
    return { status: response.status, ms: elapsed(), body };
  } catch (error) {
    if ((error as Error).name !== 'TimeoutError') {
      throw error;
    }
    return { status: null, ms: elapsed(), body: '' };
  }
}

/** Conserve une mesure dans reports/resilience/<service>.jsonl (docs/tests/resilience.md). */
export function record(service: string, scenario: string, measure: object): void {
  mkdirSync(MEASURES_DIR, { recursive: true });
  appendFileSync(
    path.join(MEASURES_DIR, `${service}.jsonl`),
    `${JSON.stringify({ scenario, ...measure })}\n`,
  );
}

/** Rien dans une réponse d'erreur ne doit décrire l'intérieur du service. */
export const INTERNAL_DETAIL =
  /stack|node_modules|\.[jt]s\b|typeorm|postgres|\bpg\b|sql|select |query|pool|connect|econn|timeout|\d+\.\d+\.\d+\.\d+/i;
