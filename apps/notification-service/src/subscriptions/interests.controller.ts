import { type AuthenticatedUser, CurrentUser, Roles } from '@collector/auth';
import { Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Put } from '@nestjs/common';
import { InterestsService } from './interests.service';

export interface InterestResponse {
  categoryId: string;
  createdAt: Date;
}

/** US-10 (COL-18) : catégories suivies par l'acheteur connecté. */
@Controller('interests')
@Roles('acheteur')
export class InterestsController {
  constructor(private readonly interests: InterestsService) {}

  @Get()
  async list(@CurrentUser() user: AuthenticatedUser): Promise<InterestResponse[]> {
    const interests = await this.interests.list(user.id);
    return interests.map(({ categoryId, createdAt }) => ({ categoryId, createdAt }));
  }

  @Put(':categoryId')
  @HttpCode(204)
  add(
    @CurrentUser() user: AuthenticatedUser,
    @Param('categoryId', new ParseUUIDPipe({ version: '4' })) categoryId: string,
  ): Promise<void> {
    return this.interests.add(user, categoryId);
  }

  @Delete(':categoryId')
  @HttpCode(204)
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('categoryId', new ParseUUIDPipe({ version: '4' })) categoryId: string,
  ): Promise<void> {
    return this.interests.remove(user.id, categoryId);
  }
}
