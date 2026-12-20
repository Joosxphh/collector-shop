import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { RolesGuard } from './roles.guard';

/** Enregistre RolesGuard globalement : il s'applique à toute route décorée par @Roles. */
@Module({
  providers: [{ provide: APP_GUARD, useClass: RolesGuard }],
})
export class AuthModule {}
