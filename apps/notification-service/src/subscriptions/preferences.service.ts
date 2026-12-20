import type { AuthenticatedUser } from '@collector/auth';
import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import type { UpdatePreferencesDto } from './dto/update-preferences.dto';
import { Subscriber } from './subscriber.entity';

export interface Channels {
  inApp: boolean;
  email: boolean;
}

export interface PreferencesResponse {
  newArticle: Channels;
  priceChange: Channels;
}

/** Préférences d'un acheteur qui n'a encore rien réglé (valeurs par défaut des colonnes). */
const DEFAULT_PREFERENCES: PreferencesResponse = {
  newArticle: { inApp: true, email: false },
  priceChange: { inApp: true, email: false },
};

@Injectable()
export class PreferencesService {
  constructor(private readonly dataSource: DataSource) {}

  async get(userId: string): Promise<PreferencesResponse> {
    const subscriber = await this.dataSource.manager.findOneBy(Subscriber, { userId });
    return subscriber ? toResponse(subscriber) : DEFAULT_PREFERENCES;
  }

  update(user: AuthenticatedUser, dto: UpdatePreferencesDto): Promise<PreferencesResponse> {
    return this.dataSource.transaction(async (manager) => {
      await registerSubscriber(manager, user);
      const subscriber = await manager.findOneOrFail(Subscriber, {
        where: { userId: user.id },
        lock: { mode: 'pessimistic_write' },
      });
      if ((dto.newArticle?.email || dto.priceChange?.email) && !subscriber.emailAddress) {
        throw new BadRequestException(['email : aucune adresse email sur ce compte']);
      }
      subscriber.newArticleInApp = dto.newArticle?.inApp ?? subscriber.newArticleInApp;
      subscriber.newArticleEmail = dto.newArticle?.email ?? subscriber.newArticleEmail;
      subscriber.priceChangeInApp = dto.priceChange?.inApp ?? subscriber.priceChangeInApp;
      subscriber.priceChangeEmail = dto.priceChange?.email ?? subscriber.priceChangeEmail;
      return toResponse(await manager.save(subscriber));
    });
  }
}

/** Crée l'abonné s'il n'existe pas, et met à jour son adresse si le jeton en contient une. */
export async function registerSubscriber(
  manager: EntityManager,
  { id: userId, email }: AuthenticatedUser,
): Promise<void> {
  const insert = manager
    .createQueryBuilder()
    .insert()
    .into(Subscriber)
    .values({ userId, emailAddress: email ?? null });
  await (email ? insert.orUpdate(['email_address'], ['user_id']) : insert.orIgnore()).execute();
}

function toResponse(subscriber: Subscriber): PreferencesResponse {
  return {
    newArticle: { inApp: subscriber.newArticleInApp, email: subscriber.newArticleEmail },
    priceChange: { inApp: subscriber.priceChangeInApp, email: subscriber.priceChangeEmail },
  };
}
