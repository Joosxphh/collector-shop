import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsNotEmpty,
  IsString,
  IsUrl,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Trim } from '../../common/trim.transform';

/** Prix maximal accepté : 1 000 000 € (reste loin de la limite d'un integer PostgreSQL). */
export const MAX_PRICE_CENTS = 100_000_000;
export const MAX_PHOTOS = 10;

/** Corps de POST /articles (US-06). Montants en centimes d'euro. */
export class CreateArticleDto {
  @IsUUID('4')
  shopId!: string;

  @IsUUID('4')
  categoryId!: string;

  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  title!: string;

  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(5000)
  description!: string;

  @IsInt()
  @Min(1)
  @Max(MAX_PRICE_CENTS)
  priceCents!: number;

  @IsInt()
  @Min(0)
  @Max(MAX_PRICE_CENTS)
  shippingCents!: number;

  /** Au moins une photo (URL HTTPS d'une image déjà téléversée). */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_PHOTOS)
  @IsUrl({ protocols: ['https'], require_protocol: true }, { each: true })
  photoUrls!: string[];
}
