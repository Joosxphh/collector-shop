import { startLogin } from '../start-login';

/** GET /auth/register : formulaire d'inscription de Keycloak (US-01), puis le catalogue. */
export const GET = (request: Request) => startLogin(request, true);
