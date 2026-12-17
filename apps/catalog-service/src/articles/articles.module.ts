import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Article } from './article.entity';
import { ArticlesController } from './articles.controller';
import { ArticlesService } from './articles.service';
import { PriceHistory } from './price-history.entity';

@Module({
  imports: [TypeOrmModule.forFeature([Article, PriceHistory])],
  controllers: [ArticlesController],
  providers: [ArticlesService],
})
export class ArticlesModule {}
