import { ConflictException, NotFoundException } from '@nestjs/common';
import { QueryFailedError, type Repository } from 'typeorm';
import { CategoriesService } from './categories.service';
import { Category } from './category.entity';

function uniqueViolation(): QueryFailedError {
  return new QueryFailedError(
    'INSERT ...',
    [],
    Object.assign(new Error('duplicate'), { code: '23505' }),
  );
}

describe('CategoriesService', () => {
  let repository: jest.Mocked<Pick<Repository<Category>, 'find' | 'findOneBy' | 'create' | 'save'>>;
  let service: CategoriesService;

  beforeEach(() => {
    repository = {
      find: jest.fn(),
      findOneBy: jest.fn(),
      create: jest.fn((data) => Object.assign(new Category(), data)),
      save: jest.fn(async (category) => category as Category),
    } as never;
    service = new CategoriesService(repository as unknown as Repository<Category>);
  });

  it('liste les catégories par nom', async () => {
    repository.find.mockResolvedValue([]);
    await service.findAll();
    expect(repository.find).toHaveBeenCalledWith({ order: { name: 'ASC' } });
  });

  it('crée une catégorie', async () => {
    const category = await service.create({ name: 'Figurines' });
    expect(category.name).toBe('Figurines');
    expect(repository.save).toHaveBeenCalledTimes(1);
  });

  it('convertit une violation d’unicité en 409', async () => {
    repository.save.mockRejectedValue(uniqueViolation());
    await expect(service.create({ name: 'Figurines' })).rejects.toBeInstanceOf(ConflictException);
  });

  it('laisse passer les autres erreurs', async () => {
    repository.save.mockRejectedValue(new Error('connexion perdue'));
    await expect(service.create({ name: 'Figurines' })).rejects.toThrow('connexion perdue');
  });

  it('renvoie 404 si la catégorie à modifier n’existe pas', async () => {
    repository.findOneBy.mockResolvedValue(null);
    await expect(service.update('id', { name: 'X' })).rejects.toBeInstanceOf(NotFoundException);
  });

  it('ne modifie pas le nom si le PATCH ne le contient pas', async () => {
    const existing = Object.assign(new Category(), { id: 'id', name: 'Figurines' });
    repository.findOneBy.mockResolvedValue(existing);
    expect((await service.update('id', {})).name).toBe('Figurines');
  });
});
