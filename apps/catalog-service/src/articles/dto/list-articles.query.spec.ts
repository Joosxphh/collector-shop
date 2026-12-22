import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { ListArticlesQuery, MAX_PAGE_SIZE } from './list-articles.query';

const parse = (query: Record<string, string>) => {
  const instance = plainToInstance(ListArticlesQuery, query);
  return { instance, errors: validateSync(instance) };
};

describe('ListArticlesQuery', () => {
  it('applique les valeurs par défaut : page 1, 20 par page', () => {
    const { instance, errors } = parse({});
    expect(errors).toHaveLength(0);
    expect(instance).toMatchObject({ page: 1, limit: MAX_PAGE_SIZE });
    expect(MAX_PAGE_SIZE).toBe(20);
  });

  it('convertit les paramètres de requête (chaînes) en nombres', () => {
    expect(parse({ page: '2', limit: '10' }).instance).toMatchObject({ page: 2, limit: 10 });
  });

  it.each([
    ['limit au-delà de 20', { limit: '21' }, 'limit'],
    ['limit nulle', { limit: '0' }, 'limit'],
    ['page nulle', { page: '0' }, 'page'],
    ['page non entière', { page: '1.5' }, 'page'],
    ['catégorie non UUID', { categoryId: 'figurines' }, 'categoryId'],
  ])('refuse %s', (_label, query, property) => {
    expect(parse(query).errors.map((error) => error.property)).toEqual([property]);
  });
});
