import 'server-only';
import { redirect } from 'next/navigation';
import { config } from './config';
import { getAccessToken } from './session';

/** Erreur renvoyée par une API (corps NestJS : { statusCode, message, error }). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly messages: string[],
  ) {
    super(`API : HTTP ${status} ${messages.join(' ; ')}`);
  }
}

export interface ApiOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** Appel authentifié : jeton de l'utilisateur, connexion demandée s'il n'en a pas. */
  auth?: boolean;
  /** Clé d'idempotence : la même requête répétée n'est exécutée qu'une fois. */
  idempotencyKey?: string;
  /** Page à rouvrir après la connexion. */
  returnTo?: string;
}

export function errorMessages(body: unknown, fallback: string): string[] {
  const message = (body as { message?: unknown } | null)?.message;
  if (Array.isArray(message)) {
    return message.filter((item): item is string => typeof item === 'string');
  }
  return typeof message === 'string' ? [message] : [fallback];
}

/** Appel d'une API par la gateway ; renvoie le corps JSON, ou undefined pour une réponse vide. */
export async function api<T>(path: string, options: ApiOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (options.auth) {
    const token = await getAccessToken();
    if (!token) {
      redirect(loginPath(options.returnTo));
    }
    headers.Authorization = `Bearer ${token}`;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.idempotencyKey) {
    headers['Idempotency-Key'] = options.idempotencyKey;
  }
  const response = await fetch(`${config().gatewayUrl}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status === 401 && options.auth) {
    // Jeton refusé par la gateway (session révoquée dans Keycloak) : nouvelle connexion.
    redirect(loginPath(options.returnTo));
  }
  const text = await response.text();
  const body: unknown = text ? JSON.parse(text) : undefined;
  if (!response.ok) {
    throw new ApiError(response.status, errorMessages(body, response.statusText));
  }
  return body as T;
}

export const loginPath = (returnTo = '/') => `/auth/login?returnTo=${encodeURIComponent(returnTo)}`;
