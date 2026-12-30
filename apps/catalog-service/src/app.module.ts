import { AuthModule } from '@collector/auth';
import { DatabaseModule } from '@collector/database';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ArticlesModule } from './articles/articles.module';
import { CategoriesModule } from './categories/categories.module';
import { catalogDataSourceOptions } from './database/database.config';
import { HealthModule } from './health/health.module';
import { ModerationModule } from './moderation/moderation.module';
import { SellersModule } from './sellers/sellers.module';
import { ShopsModule } from './shops/shops.module';

@Module({
  imports: [
    // Options lues à l'initialisation du module (et non à l'import du fichier) : les tests
    // d'intégration fixent CATALOG_DATABASE_URL juste avant de créer l'application.
    TypeOrmModule.forRootAsync({ useFactory: () => catalogDataSourceOptions() }),
    AuthModule,
    DatabaseModule,
    HealthModule,
    CategoriesModule,
    ShopsModule,
    ArticlesModule,
    ModerationModule,
    SellersModule,
  ],
})
export class AppModule {}
