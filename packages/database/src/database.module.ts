import {
  Controller,
  Get,
  type MiddlewareConsumer,
  Module,
  type NestModule,
  ServiceUnavailableException,
} from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { DatabaseUnavailableFilter, UNAVAILABLE_MESSAGE } from './database-unavailable';
import { READINESS_DEADLINE_MS, REQUEST_DEADLINE_MS, withDeadline } from './deadline';

/**
 * Sonde de disponibilité : 503 tant que PostgreSQL ne répond pas, pour que Kubernetes retire le
 * pod du Service. La sonde de vie (/health) n'interroge pas la base.
 */
@Controller('health/ready')
export class ReadinessController {
  constructor(private readonly dataSource: DataSource) {}

  @Get()
  async check(): Promise<{ status: 'ok' }> {
    try {
      await withDeadline(READINESS_DEADLINE_MS, () => this.dataSource.query('SELECT 1'));
    } catch {
      throw new ServiceUnavailableException(UNAVAILABLE_MESSAGE);
    }
    return { status: 'ok' };
  }
}

/**
 * Comportement commun des services quand PostgreSQL est en panne : temps limité par requête
 * HTTP, réponse 503 et sonde de disponibilité. Le service fournit la DataSource TypeORM, dont
 * les options comprennent databaseTimeouts().
 */
@Module({
  controllers: [ReadinessController],
  providers: [{ provide: APP_FILTER, useClass: DatabaseUnavailableFilter }],
})
export class DatabaseModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply((_request: unknown, _response: unknown, next: () => void) =>
        withDeadline(REQUEST_DEADLINE_MS, next),
      )
      .forRoutes('{*path}');
  }
}
