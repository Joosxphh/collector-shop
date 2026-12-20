import path from 'node:path';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';

/** Même image et même realm que docker-compose.yml. */
const KEYCLOAK_IMAGE = 'quay.io/keycloak/keycloak:26.8';
const REALM_FILE = path.resolve(__dirname, '../../../../infra/keycloak/realm-collector.json');
export const CATALOG_CLIENT_SECRET = 'secret-de-test';
/** Identifiant fixé dans le realm (le compte de service n'a pas le droit de le lire). */
export const SELLER_ROLE_ID = '7c0e5a52-6f0b-4d0c-9a55-0f5b1c7d2e10';

/** Keycloak jetable, realm du projet importé : les permissions testées sont les vraies. */
export class Keycloak {
  private constructor(private readonly container: StartedTestContainer) {}

  static async start(): Promise<Keycloak> {
    const container = await new GenericContainer(KEYCLOAK_IMAGE)
      .withEnvironment({
        KC_BOOTSTRAP_ADMIN_USERNAME: 'admin',
        KC_BOOTSTRAP_ADMIN_PASSWORD: 'admin',
        KEYCLOAK_CATALOG_CLIENT_SECRET: CATALOG_CLIENT_SECRET,
      })
      .withCopyFilesToContainer([
        { source: REALM_FILE, target: '/opt/keycloak/data/import/realm-collector.json' },
      ])
      .withCommand(['start-dev', '--import-realm'])
      .withExposedPorts(8080)
      .withWaitStrategy(Wait.forHttp('/realms/collector', 8080))
      .withStartupTimeout(150_000)
      .start();
    return new Keycloak(container);
  }

  get url(): string {
    return `http://${this.container.getHost()}:${this.container.getMappedPort(8080)}`;
  }

  /** Environnement de catalog-service pour joindre ce Keycloak. */
  get env(): Record<string, string> {
    return {
      KEYCLOAK_URL: this.url,
      KEYCLOAK_CATALOG_CLIENT_SECRET: CATALOG_CLIENT_SECRET,
      KEYCLOAK_SELLER_ROLE_ID: SELLER_ROLE_ID,
    };
  }

  /** Jeton d'un utilisateur (client de test, grant password), décodé. */
  async tokenOf(username: string, password: string): Promise<{ sub: string; roles: string[] }> {
    const response = await fetch(`${this.url}/realms/collector/protocol/openid-connect/token`, {
      method: 'POST',
      body: new URLSearchParams({
        client_id: 'collector-tests',
        grant_type: 'password',
        username,
        password,
      }),
    });
    const { access_token: token } = (await response.json()) as { access_token: string };
    const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()) as {
      sub: string;
      realm_access: { roles: string[] };
    };
    return { sub: claims.sub, roles: claims.realm_access.roles };
  }

  /** Crée un compte comme le ferait l'inscription (rôles par défaut du realm). */
  async createUser(email: string, password: string): Promise<void> {
    const response = await this.admin('/users', {
      method: 'POST',
      body: JSON.stringify({
        username: email,
        email,
        firstName: 'Camille',
        lastName: 'Collection',
        enabled: true,
        credentials: [{ type: 'password', value: password, temporary: false }],
      }),
    });
    if (response.status !== 201) {
      throw new Error(`Création du compte : ${response.status} ${await response.text()}`);
    }
  }

  async stop(): Promise<void> {
    await this.container.stop();
  }

  private async admin(pathname: string, init: RequestInit): Promise<Response> {
    const token = await fetch(`${this.url}/realms/master/protocol/openid-connect/token`, {
      method: 'POST',
      body: new URLSearchParams({
        client_id: 'admin-cli',
        grant_type: 'password',
        username: 'admin',
        password: 'admin',
      }),
    }).then(async (response) => ((await response.json()) as { access_token: string }).access_token);
    return fetch(`${this.url}/admin/realms/collector${pathname}`, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    });
  }
}
