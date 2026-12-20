import { type AuthenticatedUser, CurrentUser, Roles } from '@collector/auth';
import { Body, Controller, Get, Patch } from '@nestjs/common';
import { UpdatePreferencesDto } from './dto/update-preferences.dto';
import { type PreferencesResponse, PreferencesService } from './preferences.service';

/** US-10 (COL-18) : canaux choisis par l'acheteur pour chaque type de notification. */
@Controller('preferences')
@Roles('acheteur')
export class PreferencesController {
  constructor(private readonly preferences: PreferencesService) {}

  @Get()
  get(@CurrentUser() user: AuthenticatedUser): Promise<PreferencesResponse> {
    return this.preferences.get(user.id);
  }

  @Patch()
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdatePreferencesDto,
  ): Promise<PreferencesResponse> {
    return this.preferences.update(user, dto);
  }
}
