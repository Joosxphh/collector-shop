import { OutboxModule } from '@collector/messaging';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CategoriesModule } from '../categories/categories.module';
import { ShopsModule } from '../shops/shops.module';
import { Article } from './article.entity';
import { ArticlesController } from './articles.controller';
import { ArticlesService } from './articles.service';
import { PriceHistory } from './price-history.entity';
import { SellerArticlesController } from './seller-articles.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([Article, PriceHistory]),
    ShopsModule,
    CategoriesModule,
    OutboxModule,
  ],
  controllers: [ArticlesController, SellerArticlesController],
  providers: [ArticlesService],
})
export class ArticlesModule {}
