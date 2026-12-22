import { DataSource } from 'typeorm';
import { ArticleStatus } from '../src/articles/article-status';
import { Article } from '../src/articles/article.entity';
import { Category } from '../src/categories/category.entity';
import { catalogDataSourceOptions } from '../src/database/database.config';
import { Shop } from '../src/shops/shop.entity';
import { type CatalogDatabase, startCatalogDatabase } from './support/catalog-database';
import { CONTAINER_TIMEOUT } from './support/test-app';

describe('Migrations du schéma catalog', () => {
  let database: CatalogDatabase;
  let dataSource: DataSource;

  beforeAll(async () => {
    database = await startCatalogDatabase();
    dataSource = new DataSource(catalogDataSourceOptions({ CATALOG_DATABASE_URL: database.url }));
    await dataSource.initialize();
  }, CONTAINER_TIMEOUT);

  afterAll(async () => {
    await dataSource?.destroy();
    await database?.container.stop();
  });

  it('RejectionReasons conserve le motif des articles déjà rejetés', async () => {
    const { manager } = dataSource;
    const category = await manager.save(manager.create(Category, { name: 'Vinyles' }));
    const shop = await manager.save(
      manager.create(Shop, { sellerId: 'vendeur-1', name: 'Boutique', description: null }),
    );
    const article = await manager.save(
      manager.create(Article, {
        shopId: shop.id,
        sellerId: shop.sellerId,
        categoryId: category.id,
        title: 'Vinyle',
        description: 'Pressage original',
        priceCents: 1_000,
        shippingCents: 0,
        photoUrls: ['https://images.collector.test/1.jpg'],
        status: ArticleStatus.REJETE,
        rejectionReasons: ['Photos floues'],
      }),
    );

    // Migrations annulées jusqu'à RejectionReasons comprise.
    const toUndo = dataSource.migrations.length - 5;
    for (let n = 0; n < toUndo; n++) {
      await dataSource.undoLastMigration();
    }
    expect(await dataSource.query('SELECT rejection_reason FROM catalog.articles')).toEqual([
      { rejection_reason: 'Photos floues' },
    ]);

    await dataSource.runMigrations();
    expect(await manager.findOneByOrFail(Article, { id: article.id })).toMatchObject({
      rejectionReasons: ['Photos floues'],
    });
  });
});
