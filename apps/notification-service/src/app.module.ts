import { AuthModule } from '@collector/auth';
import { DatabaseModule } from '@collector/database';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { notificationDataSourceOptions } from './database/database.config';
import { HealthModule } from './health/health.module';
import { NotificationsModule } from './notifications/notifications.module';
import { SubscriptionsModule } from './subscriptions/subscriptions.module';

@Module({
  imports: [
    // Options lues à l'initialisation du module : les tests d'intégration fixent
    // NOTIFICATION_DATABASE_URL juste avant de créer l'application.
    TypeOrmModule.forRootAsync({ useFactory: () => notificationDataSourceOptions() }),
    AuthModule,
    DatabaseModule,
    HealthModule,
    SubscriptionsModule,
    NotificationsModule,
  ],
})
export class AppModule {}
