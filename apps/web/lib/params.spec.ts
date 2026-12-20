// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { catalogParams, isUuid, pageParam } from './params';

const ID = '3f1c2b9a-4d5e-4f60-8a7b-9c0d1e2f3a4b';

describe('paramètres d’adresse', () => {
  it('garde une catégorie et une page valides', () => {
    expect(catalogParams({ categorie: ID, page: '3' })).toEqual({ categoryId: ID, page: 3 });
  });

  it('ignore les valeurs invalides', () => {
    expect(catalogParams({ categorie: "1' OR 1=1", page: '-2' })).toEqual({
      categoryId: undefined,
      page: 1,
    });
    expect(pageParam('1.5')).toBe(1);
    expect(pageParam(undefined)).toBe(1);
    expect(isUuid(42)).toBe(false);
  });
});
