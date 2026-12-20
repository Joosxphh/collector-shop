import { SetMetadata } from '@nestjs/common';
import type { Role } from './gateway-identity';

export const ROLES_KEY = 'roles';

/**
 * Réserve une route (ou toutes les routes d'un contrôleur) aux utilisateurs ayant au
 * moins un des rôles donnés. Sans ce décorateur, la route n'exige aucun rôle.
 * Le décorateur de méthode prime sur celui du contrôleur.
 *
 * @example
 * @Post()
 * @Roles('admin')
 * create() {}
 */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);
