import type { AuthenticatedUser } from '@collector/auth';
import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { KeycloakRolesClient } from './keycloak-roles.client';
import { SellerCharter } from './seller-charter.entity';

/** Version de la charte vendeur particulier affichée par l'application web. */
export const SELLER_CHARTER_VERSION = '2026-12';

export interface SellerActivationResponse {
  charterVersion: string;
  acceptedAt: Date;
  /** Le jeton en cours n'a pas encore le rôle : l'application doit en demander un nouveau. */
  roles: string[];
}

/**
 * US-02 (COL-10) : un acheteur devient vendeur en acceptant la charte.
 *
 * L'acceptation est enregistrée d'abord : si Keycloak est indisponible, une nouvelle demande
 * attribue le rôle sans changer la date d'acceptation. Le compte reste le même (même
 * identifiant) : l'historique d'acheteur est conservé.
 */
@Injectable()
export class SellersService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly keycloak: KeycloakRolesClient,
  ) {}

  async becomeSeller(
    user: AuthenticatedUser,
    charterVersion: string,
  ): Promise<SellerActivationResponse> {
    const repository = this.dataSource.getRepository(SellerCharter);
    await repository
      .createQueryBuilder()
      .insert()
      .values({ userId: user.id, charterVersion, acceptedAt: new Date() })
      .orIgnore()
      .execute();
    const charter = await repository.findOneByOrFail({ userId: user.id });

    await this.keycloak.grantSellerRole(user.id);
    return {
      charterVersion: charter.charterVersion,
      acceptedAt: charter.acceptedAt,
      roles: [...new Set([...user.roles, 'vendeur'])],
    };
  }
}
