import { BadRequestException, Body, Controller, HttpCode, Post } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { CurrentUser } from '../auth/current-user.decorator';
import type { AuthenticatedUser } from '../auth/gateway-identity';
import { Roles } from '../auth/roles.decorator';

export interface Category {
  id: string;
  name: string;
  createdBy: string;
}

/**
 * Endpoint de test de l'autorisation (COL-29) : la création de catégorie est réservée aux
 * administrateurs. Pas de persistance pour l'instant.
 */
@Controller('categories')
export class CategoriesController {
  @Post()
  @HttpCode(201)
  @Roles('admin')
  create(@Body() body: unknown, @CurrentUser() user: AuthenticatedUser): Category {
    const name = (body as { name?: unknown } | undefined)?.name;
    if (typeof name !== 'string' || name.trim() === '') {
      throw new BadRequestException('Le champ "name" est obligatoire');
    }
    return { id: randomUUID(), name: name.trim(), createdBy: user.id };
  }
}
