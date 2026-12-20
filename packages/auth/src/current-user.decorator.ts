import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { AuthenticatedUser } from './gateway-identity';
import type { AuthenticatedRequest } from './roles.guard';

/** Utilisateur authentifié, renseigné par RolesGuard sur les routes protégées par @Roles. */
export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthenticatedUser | undefined =>
    context.switchToHttp().getRequest<AuthenticatedRequest>().user,
);
