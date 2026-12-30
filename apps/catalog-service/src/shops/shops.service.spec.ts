import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { QueryFailedError, type Repository } from 'typeorm';
import { Shop } from './shop.entity';
import { PRIVATE_SELLER_BADGE, toShopResponse } from './shop.response';
import { ShopsService } from './shops.service';

describe('ShopsService', () => {
  let repository: jest.Mocked<Pick<Repository<Shop>, 'find' | 'findOneBy' | 'create' | 'save'>>;
  let service: ShopsService;

  beforeEach(() => {
    repository = {
      find: jest.fn(),
      findOneBy: jest.fn(),
      create: jest.fn((data) => Object.assign(new Shop(), data)),
      save: jest.fn(async (shop) => shop as Shop),
    } as never;
    service = new ShopsService(repository as unknown as Repository<Shop>);
  });

  const shopOf = (sellerId: string) => Object.assign(new Shop(), { id: 'shop-1', sellerId });

  describe('getOwnedShop (contrôle de propriété)', () => {
    it('renvoie la boutique du vendeur', async () => {
      repository.findOneBy.mockResolvedValue(shopOf('vendeur-1'));
      await expect(service.getOwnedShop('shop-1', 'vendeur-1')).resolves.toMatchObject({
        id: 'shop-1',
      });
    });

    it('renvoie 403 si la boutique appartient à un autre vendeur', async () => {
      repository.findOneBy.mockResolvedValue(shopOf('vendeur-2'));
      await expect(service.getOwnedShop('shop-1', 'vendeur-1')).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('renvoie 404 si la boutique n’existe pas', async () => {
      repository.findOneBy.mockResolvedValue(null);
      await expect(service.getOwnedShop('shop-1', 'vendeur-1')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  it('rattache la boutique créée au vendeur, description absente = null', async () => {
    const shop = await service.create('vendeur-1', { name: 'Vintage 80s' });
    expect(shop).toMatchObject({ sellerId: 'vendeur-1', name: 'Vintage 80s', description: null });
  });

  it('renvoie 409 si le vendeur possède déjà une boutique de ce nom', async () => {
    repository.save.mockRejectedValue(
      new QueryFailedError('INSERT', [], Object.assign(new Error('dup'), { code: '23505' })),
    );
    await expect(service.create('vendeur-1', { name: 'Vintage 80s' })).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('ne prend pas une panne de base pour une boutique en double', async () => {
    const failure = new Error('connexion perdue');
    repository.save.mockRejectedValue(failure);
    await expect(service.create('vendeur-1', { name: 'Vintage 80s' })).rejects.toBe(failure);
  });

  it('explique chaque refus au vendeur', async () => {
    repository.save.mockRejectedValue(
      new QueryFailedError('INSERT', [], Object.assign(new Error('dup'), { code: '23505' })),
    );
    await expect(service.create('vendeur-1', { name: 'Vintage 80s' })).rejects.toThrow(
      /déjà.*Vintage 80s/,
    );
    repository.findOneBy.mockResolvedValue(null);
    await expect(service.getOwnedShop('shop-1', 'vendeur-1')).rejects.toThrow(/introuvable/);
    repository.findOneBy.mockResolvedValue(shopOf('vendeur-2'));
    await expect(service.getOwnedShop('shop-1', 'vendeur-1')).rejects.toThrow(/appartient pas/);
  });

  it('liste les boutiques du vendeur par date de création', async () => {
    repository.find.mockResolvedValue([]);
    await service.findBySeller('vendeur-1');
    expect(repository.find).toHaveBeenCalledWith({
      where: { sellerId: 'vendeur-1' },
      order: { createdAt: 'ASC' },
    });
  });

  it('ajoute le badge « Vendeur particulier » à la réponse', () => {
    expect(toShopResponse(shopOf('vendeur-1')).badge).toBe(PRIVATE_SELLER_BADGE);
    expect(PRIVATE_SELLER_BADGE).toBe('Vendeur particulier');
  });
});
