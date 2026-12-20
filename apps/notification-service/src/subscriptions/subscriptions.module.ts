import { Module } from '@nestjs/common';
import { FollowedArticlesController } from './followed-articles.controller';
import { FollowedArticlesService } from './followed-articles.service';
import { InterestsController } from './interests.controller';
import { InterestsService } from './interests.service';
import { PreferencesController } from './preferences.controller';
import { PreferencesService } from './preferences.service';

/** Réglages de l'acheteur : préférences, centres d'intérêt (US-10) et articles suivis (US-12). */
@Module({
  controllers: [PreferencesController, InterestsController, FollowedArticlesController],
  providers: [PreferencesService, InterestsService, FollowedArticlesService],
})
export class SubscriptionsModule {}
