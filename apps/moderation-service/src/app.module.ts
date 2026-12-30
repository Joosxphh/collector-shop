import { DatabaseModule } from '@collector/database';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { moderationDataSourceOptions } from './database/database.config';
import { HealthModule } from './health/health.module';
import { ModerationModule } from './moderation/moderation.module';

@Module({
  imports: [
    // Options lues à l'initialisation du module : les tests d'intégration fixent
    // MODERATION_DATABASE_URL juste avant de créer l'application.
    TypeOrmModule.forRootAsync({ useFactory: () => moderationDataSourceOptions() }),
    DatabaseModule,
    HealthModule,
    ModerationModule,
  ],
})
export class AppModule {}
