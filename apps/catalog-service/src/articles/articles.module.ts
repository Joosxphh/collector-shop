import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CategoriesModule } from '../categories/categories.module';
import { OutboxModule } from '../outbox/outbox.module';
import { ShopsModule } from '../shops/shops.module';
import { Article } from './article.entity';
import { ArticlesController } from './articles.controller';
import { ArticlesService } from './articles.service';
import { PriceHistory } from './price-history.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([Article, PriceHistory]),
    ShopsModule,
    CategoriesModule,
    OutboxModule,
  ],
  controllers: [ArticlesController],
  providers: [ArticlesService],
})
export class ArticlesModule {}
