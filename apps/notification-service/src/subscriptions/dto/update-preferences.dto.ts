import { Type } from 'class-transformer';
import { IsBoolean, IsObject, IsOptional, ValidateNested } from 'class-validator';

/** Canaux d'un type de notification ; un canal absent garde sa valeur. */
export class ChannelsDto {
  @IsOptional()
  @IsBoolean()
  inApp?: boolean;

  @IsOptional()
  @IsBoolean()
  email?: boolean;
}

/** Corps de PATCH /preferences (US-10) : seuls les réglages fournis sont modifiés. */
export class UpdatePreferencesDto {
  /** Nouvel article dans un centre d'intérêt. */
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => ChannelsDto)
  newArticle?: ChannelsDto;

  /** Changement de prix d'un article suivi. */
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => ChannelsDto)
  priceChange?: ChannelsDto;
}
