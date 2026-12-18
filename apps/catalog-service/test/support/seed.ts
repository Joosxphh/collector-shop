import type { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { ArticleStatus } from '../../src/articles/article-status';
import { Article } from '../../src/articles/article.entity';
import { Category } from '../../src/categories/category.entity';
import { Shop } from '../../src/shops/shop.entity';

/**
 * Données de test insérées directement en base : la publication d'un article relève de la
 * modération (autre service), aucun endpoint du catalogue ne la fait.
 */
export class Seed {
  private readonly dataSource: DataSource;

  constructor(app: INestApplication) {
    this.dataSource = app.get(DataSource);
  }

  category(name: string): Promise<Category> {
    const repository = this.dataSource.getRepository(Category);
    return repository.save(repository.create({ name }));
  }

  shop(sellerId: string, name = 'Boutique de test'): Promise<Shop> {
    const repository = this.dataSource.getRepository(Shop);
    return repository.save(repository.create({ sellerId, name, description: null }));
  }

  article(shop: Shop, category: Category, overrides: Partial<Article> = {}): Promise<Article> {
    const repository = this.dataSource.getRepository(Article);
    const status = overrides.status ?? ArticleStatus.PUBLIE;
    return repository.save(
      repository.create({
        shopId: shop.id,
        sellerId: shop.sellerId,
        categoryId: category.id,
        title: 'Article de test',
        description: 'Description de test',
        priceCents: 12000,
        shippingCents: 800,
        photoUrls: ['https://images.collector.test/photo-1.jpg'],
        publishedAt: status === ArticleStatus.PUBLIE ? new Date() : null,
        ...overrides,
        status,
      }),
    );
  }
}
