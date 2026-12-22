import { createServer, type Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { collectDefaultMetrics, Histogram, Registry } from 'prom-client';

/** Port des métriques dans le chart Helm, distinct du port de l'API (jamais routé par la gateway). */
export const DEFAULT_METRICS_PORT = 9464;

/**
 * Seuils de l'histogramme de durée, en secondes. 0,3 s correspond à l'objectif de latence
 * (p95 < 300 ms, alerte CollectorLatenceOuErreurs) : le p95 calculé autour de ce seuil est
 * donc exact à la précision des seaux près.
 */
export const DURATION_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.2, 0.3, 0.5, 1, 2.5, 5];

/** Route d'une requête qu'aucun contrôleur n'a prise en charge (404 du routeur). */
export const UNMATCHED_ROUTE = 'non_routee';

export interface HttpMetrics {
  readonly registry: Registry;
  readonly duration: Histogram<'method' | 'route' | 'status_code'>;
  /** Middleware Express : mesure chaque requête à la fin de sa réponse. */
  middleware(req: Request, res: Response, next: NextFunction): void;
}

/**
 * Registre propre au service : métriques par défaut du processus Node (CPU, mémoire, boucle
 * d'événements, ramasse-miettes) et histogramme des requêtes HTTP, étiquetés par service.
 */
export function createHttpMetrics(service: string): HttpMetrics {
  const registry = new Registry();
  registry.setDefaultLabels({ service });
  collectDefaultMetrics({ register: registry });
  const duration = new Histogram({
    name: 'http_server_request_duration_seconds',
    help: 'Durée des requêtes HTTP traitées par le service, par méthode, route et code de réponse',
    labelNames: ['method', 'route', 'status_code'] as const,
    buckets: DURATION_BUCKETS,
    registers: [registry],
  });
  return {
    registry,
    duration,
    middleware(req, res, next) {
      const stop = duration.startTimer();
      res.once('finish', () => {
        stop({ method: req.method, route: routeOf(req), status_code: String(res.statusCode) });
      });
      next();
    },
  };
}

/**
 * Modèle de la route (`/articles/:id`) et non le chemin reçu : le nombre de séries reste
 * borné quels que soient les identifiants demandés.
 */
export function routeOf(req: Pick<Request, 'baseUrl' | 'route'>): string {
  const path: unknown = (req.route as { path?: unknown } | undefined)?.path;
  return typeof path === 'string' ? `${req.baseUrl}${path}` : UNMATCHED_ROUTE;
}

/** Serveur HTTP minimal : GET /metrics au format texte de Prometheus, 404 sinon. */
export function createMetricsServer(registry: Registry): Server {
  return createServer((req, res) => {
    if (req.method !== 'GET' || req.url?.split('?')[0] !== '/metrics') {
      res.writeHead(404).end();
      return;
    }
    registry.metrics().then(
      (body) => res.writeHead(200, { 'Content-Type': registry.contentType }).end(body),
      () => res.writeHead(500).end(),
    );
  });
}

/**
 * Branche la mesure des requêtes sur l'application et ouvre le port des métriques, si
 * METRICS_PORT est défini (9464 dans le chart Helm ; 0 = port libre, pour les tests). Sans lui
 * (développement local, où les services partagent la machine), rien n'est ouvert. Le serveur
 * des métriques se ferme avec l'application.
 */
export async function enableMetrics(
  app: INestApplication,
  service: string,
  port: string | number | undefined = process.env.METRICS_PORT,
): Promise<Server | undefined> {
  if (port === undefined || port === '') return undefined;
  const metrics = createHttpMetrics(service);
  app.use(metrics.middleware);
  const server = createMetricsServer(metrics.registry);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject).listen(Number(port), resolve);
  });
  app.getHttpServer().once('close', () => server.close());
  return server;
}
