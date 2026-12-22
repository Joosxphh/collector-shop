import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { isUniqueViolation } from '../database/postgres-errors';
import type { CreateShopDto } from './dto/create-shop.dto';
import { Shop } from './shop.entity';

@Injectable()
export class ShopsService {
  constructor(@InjectRepository(Shop) private readonly shops: Repository<Shop>) {}

  async create(sellerId: string, dto: CreateShopDto): Promise<Shop> {
    const shop = this.shops.create({
      sellerId,
      name: dto.name,
      description: dto.description ?? null,
    });
    try {
      return await this.shops.save(shop);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(`Vous possédez déjà une boutique « ${dto.name} »`);
      }
      throw error;
    }
  }

  findBySeller(sellerId: string): Promise<Shop[]> {
    return this.shops.find({ where: { sellerId }, order: { createdAt: 'ASC' } });
  }

  /**
   * Contrôle de propriété : renvoie la boutique si elle appartient au vendeur.
   * 404 si elle n'existe pas, 403 si elle appartient à un autre vendeur.
   */
  async getOwnedShop(shopId: string, sellerId: string): Promise<Shop> {
    const shop = await this.shops.findOneBy({ id: shopId });
    if (!shop) {
      throw new NotFoundException('Boutique introuvable');
    }
    if (shop.sellerId !== sellerId) {
      throw new ForbiddenException('Cette boutique ne vous appartient pas');
    }
    return shop;
  }
}
