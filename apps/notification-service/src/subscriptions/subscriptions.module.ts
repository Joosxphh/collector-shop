import { Module } from '@nestjs/common';
import { InterestsController } from './interests.controller';
import { InterestsService } from './interests.service';
import { PreferencesController } from './preferences.controller';
import { PreferencesService } from './preferences.service';

/** Réglages de l'acheteur : préférences et centres d'intérêt (US-10). */
@Module({
  controllers: [PreferencesController, InterestsController],
  providers: [PreferencesService, InterestsService],
})
export class SubscriptionsModule {}
