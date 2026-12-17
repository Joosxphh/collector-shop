import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';

/** Taille de page maximale du catalogue public (US-04). */
export const MAX_PAGE_SIZE = 20;

/** Paramètres de GET /articles : ?categoryId=<uuid>&page=1&limit=20 */
export class ListArticlesQuery {
  @IsOptional()
  @IsUUID('4')
  categoryId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_SIZE)
  limit: number = MAX_PAGE_SIZE;
}
