import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { Trim } from './category-name';

export class CreateCategoryDto {
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;
}
