import { startLogin } from '../start-login';

/** GET /auth/login?returnTo=/vendeur : page de connexion de Keycloak. */
export const GET = (request: Request) => startLogin(request, false);
