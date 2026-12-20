import { IsInt, Max, Min } from 'class-validator';
import { MAX_PRICE_CENTS } from './create-article.dto';

/** Corps de PATCH /articles/:id/price (US-09). Montant en centimes d'euro. */
export class ChangePriceDto {
  @IsInt()
  @Min(1)
  @Max(MAX_PRICE_CENTS)
  priceCents!: number;
}
