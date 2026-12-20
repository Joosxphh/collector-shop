import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { type KeycloakAdminConfig, readKeycloakAdminConfig } from './keycloak.config';

/** Marge avant l'expiration du jeton de service, pour ne pas l'utiliser périmé. */
const TOKEN_MARGIN_MS = 30_000;
const REQUEST_TIMEOUT_MS = 5_000;

/**
 * Attribution du rôle vendeur par l'API d'administration de Keycloak, avec le compte de
 * service catalog-service. Ce compte ne peut rien faire d'autre : ni lire un utilisateur, ni
 * attribuer un autre rôle (permissions fines du realm, voir infra/keycloak/realm-collector.json).
 */
@Injectable()
export class KeycloakRolesClient {
  private readonly logger = new Logger(KeycloakRolesClient.name);
  private readonly config: KeycloakAdminConfig | null;
  private token?: { value: string; expiresAt: number };

  constructor(config: KeycloakAdminConfig | null = readKeycloakAdminConfig()) {
    this.config = config;
    if (!config) {
      this.logger.warn('Keycloak non configuré : l’activation du rôle vendeur est indisponible');
    }
  }

  /** Idempotent : attribuer un rôle déjà présent ne change rien. */
  async grantSellerRole(userId: string): Promise<void> {
    const config = this.requireConfig();
    const response = await this.call(
      `${config.url}/admin/realms/${config.realm}/users/${encodeURIComponent(userId)}/role-mappings/realm`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${await this.accessToken(config)}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify([{ id: config.sellerRoleId, name: 'vendeur' }]),
      },
    );
    if (response.status === 401) {
      // Jeton révoqué ou clés changées : un nouveau jeton à la prochaine demande.
      this.token = undefined;
    }
    if (!response.ok) {
      throw this.unavailable(`attribution du rôle vendeur : HTTP ${response.status}`);
    }
  }

  private async accessToken(config: KeycloakAdminConfig): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now()) {
      return this.token.value;
    }
    const response = await this.call(
      `${config.url}/realms/${config.realm}/protocol/openid-connect/token`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          client_id: config.clientId,
          client_secret: config.clientSecret,
        }),
      },
    );
    if (!response.ok) {
      throw this.unavailable(`jeton du compte de service : HTTP ${response.status}`);
    }
    const { access_token: value, expires_in: expiresIn } = (await response.json()) as {
      access_token: string;
      expires_in: number;
    };
    this.token = { value, expiresAt: Date.now() + expiresIn * 1_000 - TOKEN_MARGIN_MS };
    return value;
  }

  private async call(url: string, init: RequestInit): Promise<Response> {
    try {
      return await fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    } catch (error) {
      throw this.unavailable(`Keycloak injoignable : ${String(error)}`);
    }
  }

  private requireConfig(): KeycloakAdminConfig {
    if (!this.config) {
      throw this.unavailable('Keycloak non configuré');
    }
    return this.config;
  }

  private unavailable(detail: string): ServiceUnavailableException {
    this.logger.error(detail);
    return new ServiceUnavailableException(
      'Activation du rôle vendeur momentanément impossible, réessayez plus tard',
    );
  }
}
