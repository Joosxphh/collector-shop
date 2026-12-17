import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { isUniqueViolation } from '../database/postgres-errors';
import { Category } from './category.entity';
import type { CreateCategoryDto } from './dto/create-category.dto';
import type { UpdateCategoryDto } from './dto/update-category.dto';

@Injectable()
export class CategoriesService {
  constructor(@InjectRepository(Category) private readonly categories: Repository<Category>) {}

  findAll(): Promise<Category[]> {
    return this.categories.find({ order: { name: 'ASC' } });
  }

  async exists(id: string): Promise<boolean> {
    return this.categories.existsBy({ id });
  }

  async create(dto: CreateCategoryDto): Promise<Category> {
    return this.saveUnique(this.categories.create({ name: dto.name }));
  }

  async update(id: string, dto: UpdateCategoryDto): Promise<Category> {
    const category = await this.categories.findOneBy({ id });
    if (!category) {
      throw new NotFoundException('Catégorie introuvable');
    }
    if (dto.name !== undefined) {
      category.name = dto.name;
    }
    return this.saveUnique(category);
  }

  private async saveUnique(category: Category): Promise<Category> {
    try {
      return await this.categories.save(category);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(`La catégorie « ${category.name} » existe déjà`);
      }
      throw error;
    }
  }
}
