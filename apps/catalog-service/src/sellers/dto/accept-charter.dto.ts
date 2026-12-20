import { Equals, IsString } from 'class-validator';
import { SELLER_CHARTER_VERSION } from '../sellers.service';

/** Corps de POST /sellers/me (US-02) : la version de la charte lue par l'utilisateur. */
export class AcceptCharterDto {
  @IsString()
  @Equals(SELLER_CHARTER_VERSION, {
    message: `charterVersion : la charte en vigueur est la version ${SELLER_CHARTER_VERSION}`,
  })
  charterVersion!: string;
}
