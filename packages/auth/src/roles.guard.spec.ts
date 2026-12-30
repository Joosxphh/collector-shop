import { Controller, ForbiddenException, Post, UnauthorizedException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { USER_ID_HEADER, USER_ROLES_HEADER } from './gateway-identity';
import { Roles } from './roles.decorator';
import { type AuthenticatedRequest, RolesGuard } from './roles.guard';

/** Encode les rôles comme le fait Envoy (claimToHeaders d'un claim tableau). */
const envoyRoles = (roles: string[]) => Buffer.from(JSON.stringify(roles)).toString('base64');

@Controller()
class FakeController {
  @Post()
  public() {}

  @Post()
  @Roles('admin')
  adminOnly() {}

  @Post()
  @Roles('vendeur', 'admin')
  sellerOrAdmin() {}
}

@Controller()
@Roles('vendeur')
class SellerController {
  @Post()
  inherited() {}

  @Post()
  @Roles('admin')
  overridden() {}
}

function contextFor(
  controller: new () => object,
  handler: string,
  headers: Record<string, string | string[]>,
): { context: ExecutionContext; request: AuthenticatedRequest } {
  const request = { headers } as unknown as AuthenticatedRequest;
  const context = {
    getHandler: () => (controller.prototype as Record<string, unknown>)[handler],
    getClass: () => controller,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return { context, request };
}

function identity(roles: string[], id = 'user-1') {
  return { [USER_ID_HEADER]: id, [USER_ROLES_HEADER]: envoyRoles(roles) };
}

describe('RolesGuard', () => {
  const guard = new RolesGuard(new Reflector());

  describe('route sans @Roles', () => {
    it('laisse passer même sans identité', () => {
      const { context } = contextFor(FakeController, 'public', {});
      expect(guard.canActivate(context)).toBe(true);
    });
  });

  describe('route @Roles("admin")', () => {
    it('autorise un admin et attache l’utilisateur à la requête', () => {
      const { context, request } = contextFor(
        FakeController,
        'adminOnly',
        identity(['default-roles-collector', 'admin'], 'admin-id'),
      );

      expect(guard.canActivate(context)).toBe(true);
      expect(request.user).toEqual({
        id: 'admin-id',
        roles: ['default-roles-collector', 'admin'],
      });
    });

    it('refuse un vendeur avec 403', () => {
      const { context } = contextFor(
        FakeController,
        'adminOnly',
        identity(['acheteur', 'vendeur']),
      );
      expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
    });

    it('refuse un utilisateur sans aucun rôle avec 403', () => {
      const { context } = contextFor(FakeController, 'adminOnly', identity([]));
      expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
    });

    it('renvoie 401 sans en-têtes d’identité (requête non passée par la gateway)', () => {
      const { context } = contextFor(FakeController, 'adminOnly', {});
      expect(() => guard.canActivate(context)).toThrow(UnauthorizedException);
    });

    it('renvoie 401 si l’identifiant manque', () => {
      const { context } = contextFor(FakeController, 'adminOnly', {
        [USER_ROLES_HEADER]: envoyRoles(['admin']),
      });
      expect(() => guard.canActivate(context)).toThrow(UnauthorizedException);
    });

    it('renvoie 401 si les rôles manquent', () => {
      const { context } = contextFor(FakeController, 'adminOnly', { [USER_ID_HEADER]: 'u' });
      expect(() => guard.canActivate(context)).toThrow(UnauthorizedException);
    });

    it('n’accepte pas des rôles en clair (format différent de celui d’Envoy)', () => {
      const { context } = contextFor(FakeController, 'adminOnly', {
        [USER_ID_HEADER]: 'u',
        [USER_ROLES_HEADER]: 'admin',
      });
      expect(() => guard.canActivate(context)).toThrow(UnauthorizedException);
    });

    it('ne confond pas un rôle avec une sous-chaîne (« administrateur » ≠ « admin »)', () => {
      const { context } = contextFor(FakeController, 'adminOnly', identity(['administrateur']));
      expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
    });
  });

  describe('plusieurs rôles requis', () => {
    it('autorise si l’utilisateur a l’un d’eux', () => {
      const { context } = contextFor(FakeController, 'sellerOrAdmin', identity(['vendeur']));
      expect(guard.canActivate(context)).toBe(true);
    });

    it('nomme les rôles acceptés dans le refus', () => {
      const { context } = contextFor(FakeController, 'sellerOrAdmin', identity(['acheteur']));
      expect(() => guard.canActivate(context)).toThrow('vendeur ou admin');
    });

    it('refuse si l’utilisateur n’en a aucun', () => {
      const { context } = contextFor(FakeController, 'sellerOrAdmin', identity(['acheteur']));
      expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
    });
  });

  describe('@Roles sur le contrôleur', () => {
    it('s’applique aux méthodes sans @Roles', () => {
      const ok = contextFor(SellerController, 'inherited', identity(['vendeur']));
      const ko = contextFor(SellerController, 'inherited', identity(['acheteur']));

      expect(guard.canActivate(ok.context)).toBe(true);
      expect(() => guard.canActivate(ko.context)).toThrow(ForbiddenException);
    });

    it('est remplacé par le @Roles de la méthode', () => {
      const seller = contextFor(SellerController, 'overridden', identity(['vendeur']));
      const admin = contextFor(SellerController, 'overridden', identity(['admin']));

      expect(() => guard.canActivate(seller.context)).toThrow(ForbiddenException);
      expect(guard.canActivate(admin.context)).toBe(true);
    });
  });
});
