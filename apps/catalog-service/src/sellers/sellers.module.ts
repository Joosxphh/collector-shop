import { Module } from '@nestjs/common';
import { KeycloakRolesClient } from './keycloak-roles.client';
import { SellersController } from './sellers.controller';
import { SellersService } from './sellers.service';

@Module({
  controllers: [SellersController],
  providers: [
    SellersService,
    { provide: KeycloakRolesClient, useFactory: () => new KeycloakRolesClient() },
  ],
})
export class SellersModule {}
