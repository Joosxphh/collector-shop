import { Controller, Get, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AuthModule } from './auth.module';
import { CurrentUser } from './current-user.decorator';
import type { AuthenticatedUser } from './gateway-identity';
import { Roles } from './roles.decorator';

@Controller()
@Roles('vendeur')
class ShopController {
  @Get('me')
  me(@CurrentUser() user: AuthenticatedUser) {
    return user;
  }

  @Get('ouverte')
  @Roles()
  open() {
    return { ok: true };
  }
}

/**
 * Module complet, par HTTP. Les noms d'en-têtes sont écrits en clair : c'est le contrat avec la
 * gateway (claimToHeaders dans infra/helm/collector/values.yaml et infra/envoy/envoy.yaml).
 */
describe('AuthModule (requêtes transmises par la gateway)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AuthModule],
      controllers: [ShopController],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterAll(() => app.close());

  const roles = (...names: string[]) => Buffer.from(JSON.stringify(names)).toString('base64');

  it('donne au contrôleur l’utilisateur décrit par les en-têtes de la gateway', async () => {
    const { body } = await request(app.getHttpServer())
      .get('/me')
      .set({
        'x-user-id': 'vendeur-1',
        'x-user-roles': roles('acheteur', 'vendeur'),
        'x-user-email': 'alice@collector.test',
      })
      .expect(200);
    expect(body).toEqual({
      id: 'vendeur-1',
      roles: ['acheteur', 'vendeur'],
      email: 'alice@collector.test',
    });
  });

  it('protège les routes sans autre déclaration : 401 sans identité, 403 sans le rôle', async () => {
    const anonymous = await request(app.getHttpServer()).get('/me').expect(401);
    expect(anonymous.body.message).toMatch(/identité/i);
    const buyer = await request(app.getHttpServer())
      .get('/me')
      .set({ 'x-user-id': 'acheteur-1', 'x-user-roles': roles('acheteur') })
      .expect(403);
    expect(buyer.body.message).toContain('vendeur');
  });

  it('@Roles() sans rôle rouvre une route d’un contrôleur protégé', async () => {
    await request(app.getHttpServer()).get('/ouverte').expect(200, { ok: true });
  });
});
