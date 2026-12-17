import { NotFoundException } from '@nestjs/common';
import type { Repository } from 'typeorm';
import { ArticleStatus } from './article-status';
import { Article } from './article.entity';
import { ArticlesService } from './articles.service';

describe('ArticlesService (lecture publique)', () => {
  let repository: jest.Mocked<Pick<Repository<Article>, 'findAndCount' | 'findOneBy'>>;
  let service: ArticlesService;

  beforeEach(() => {
    repository = { findAndCount: jest.fn(), findOneBy: jest.fn() } as never;
    service = new ArticlesService(repository as unknown as Repository<Article>);
  });

  it('ne cherche que les articles PUBLIE, avec décalage et taille de page', async () => {
    repository.findAndCount.mockResolvedValue([[], 0]);
    await service.listPublished({ page: 3, limit: 20 });
    expect(repository.findAndCount).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { status: ArticleStatus.PUBLIE },
        skip: 40,
        take: 20,
      }),
    );
  });

  it('ajoute le filtre de catégorie s’il est fourni', async () => {
    repository.findAndCount.mockResolvedValue([[], 0]);
    await service.listPublished({ page: 1, limit: 20, categoryId: 'cat-1' });
    expect(repository.findAndCount).toHaveBeenCalledWith(
      expect.objectContaining({ where: { status: ArticleStatus.PUBLIE, categoryId: 'cat-1' } }),
    );
  });

  it.each([
    [0, 0],
    [1, 1],
    [20, 1],
    [21, 2],
    [45, 3],
  ])('calcule le nombre de pages (%i articles -> %i pages)', async (total, pages) => {
    repository.findAndCount.mockResolvedValue([[], total]);
    const result = await service.listPublished({ page: 1, limit: 20 });
    expect(result.totalPages).toBe(pages);
  });

  it('expose une vue publique sans statut ni vendeur', async () => {
    const article = Object.assign(new Article(), {
      id: 'a1',
      sellerId: 'vendeur-1',
      status: ArticleStatus.PUBLIE,
      priceCents: 12000,
      shippingCents: 800,
    });
    repository.findAndCount.mockResolvedValue([[article], 1]);
    const { items } = await service.listPublished({ page: 1, limit: 20 });
    expect(items[0]).toMatchObject({ id: 'a1', priceCents: 12000, currency: 'EUR' });
    expect(items[0]).not.toHaveProperty('sellerId');
    expect(items[0]).not.toHaveProperty('status');
  });

  it('renvoie 404 pour un article non publié ou absent', async () => {
    repository.findOneBy.mockResolvedValue(null);
    await expect(service.getPublished('a1')).rejects.toBeInstanceOf(NotFoundException);
    expect(repository.findOneBy).toHaveBeenCalledWith({ id: 'a1', status: ArticleStatus.PUBLIE });
  });
});
