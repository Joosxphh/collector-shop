import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { Trim } from './category-name';

export class UpdateCategoryDto {
  @IsOptional()
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;
}
