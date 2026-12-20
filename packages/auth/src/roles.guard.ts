import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { type AuthenticatedUser, type Role, readGatewayIdentity } from './gateway-identity';
import { ROLES_KEY } from './roles.decorator';

export interface AuthenticatedRequest extends Request {
  user?: AuthenticatedUser;
}

/**
 * Autorisation par rôle (défense en profondeur, ADR 0010) : la gateway a authentifié
 * l'utilisateur, le service vérifie qu'il a le droit d'effectuer l'action.
 *
 * - route sans @Roles : laissée passer ;
 * - identité absente ou invalide : 401 (la requête n'est pas passée par la gateway) ;
 * - aucun des rôles requis : 403.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required || required.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = readGatewayIdentity(request.headers);
    if (!user) {
      throw new UnauthorizedException('Identité utilisateur absente ou invalide');
    }
    request.user = user;

    if (!required.some((role) => user.roles.includes(role))) {
      throw new ForbiddenException(`Rôle requis : ${required.join(' ou ')}`);
    }
    return true;
  }
}
