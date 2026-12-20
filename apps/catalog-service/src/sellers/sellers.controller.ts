import { type AuthenticatedUser, CurrentUser, Roles } from '@collector/auth';
import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { AcceptCharterDto } from './dto/accept-charter.dto';
import { type SellerActivationResponse, SellersService } from './sellers.service';

/** US-02 (COL-10) : devenir vendeur. */
@Controller('sellers')
export class SellersController {
  constructor(private readonly sellers: SellersService) {}

  @Post('me')
  @HttpCode(200)
  @Roles('acheteur')
  becomeSeller(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: AcceptCharterDto,
  ): Promise<SellerActivationResponse> {
    return this.sellers.becomeSeller(user, dto.charterVersion);
  }
}
