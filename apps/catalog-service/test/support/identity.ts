import type { Role } from '../../src/auth/gateway-identity';
import { USER_ID_HEADER, USER_ROLES_HEADER } from '../../src/auth/gateway-identity';

/**
 * En-têtes d'identité tels qu'Envoy Gateway les transmet après validation du JWT
 * (rôles : tableau JSON encodé en base64).
 */
export function asUser(id: string, ...roles: Role[]): Record<string, string> {
  return {
    [USER_ID_HEADER]: id,
    [USER_ROLES_HEADER]: Buffer.from(
      JSON.stringify(['default-roles-collector', ...roles]),
    ).toString('base64'),
  };
}

export const ADMIN = asUser('9b2f6a8e-0000-4000-8000-000000000001', 'admin');
export const SELLER = asUser('9b2f6a8e-0000-4000-8000-000000000002', 'acheteur', 'vendeur');
export const OTHER_SELLER = asUser('9b2f6a8e-0000-4000-8000-000000000003', 'acheteur', 'vendeur');
export const BUYER = asUser('9b2f6a8e-0000-4000-8000-000000000004', 'acheteur');
