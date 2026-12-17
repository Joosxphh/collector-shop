import { Body, Controller, Get, Post } from '@nestjs/common';
import { CurrentUser } from '../auth/current-user.decorator';
import type { AuthenticatedUser } from '../auth/gateway-identity';
import { Roles } from '../auth/roles.decorator';
import { CreateShopDto } from './dto/create-shop.dto';
import { type ShopResponse, toShopResponse } from './shop.response';
import { ShopsService } from './shops.service';

/** US-05 (COL-13) : boutiques des vendeurs. */
@Controller('shops')
@Roles('vendeur')
export class ShopsController {
  constructor(private readonly shops: ShopsService) {}

  @Post()
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateShopDto,
  ): Promise<ShopResponse> {
    return toShopResponse(await this.shops.create(user.id, dto));
  }

  @Get('mine')
  async findMine(@CurrentUser() user: AuthenticatedUser): Promise<ShopResponse[]> {
    return (await this.shops.findBySeller(user.id)).map(toShopResponse);
  }
}
