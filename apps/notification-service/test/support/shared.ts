import { USER_EMAIL_HEADER } from '@collector/auth';
import { asUser } from '../../../catalog-service/test/support/identity';

/** Outils de test communs, définis dans catalog-service (conteneurs, bus, identités). */
export { startCatalogDatabase } from '../../../catalog-service/test/support/catalog-database';
export { EventBus } from '../../../catalog-service/test/support/event-bus';
export { eventually } from '../../../catalog-service/test/support/eventually';
export { ADMIN, SELLER } from '../../../catalog-service/test/support/identity';
export { Seed } from '../../../catalog-service/test/support/seed';
export * from '../../../catalog-service/test/support/toxiproxy';
export {
  CONTAINER_TIMEOUT,
  createTestApp as createCatalogApp,
} from '../../../catalog-service/test/support/test-app';
export { createModerationApp } from '../../../moderation-service/test/support/moderation-app';

/** Acheteur connecté : la gateway transmet aussi son adresse email à ce service. */
const asBuyer = (id: string, email: string): Record<string, string> => ({
  ...asUser(id, 'acheteur'),
  [USER_EMAIL_HEADER]: email,
});

export const ALICE = asBuyer('9b2f6a8e-0000-4000-8000-00000000000a', 'alice@collector.test');
export const BOB = asBuyer('9b2f6a8e-0000-4000-8000-00000000000b', 'bob@collector.test');
/** Compte sans adresse email dans son jeton. */
export const NO_EMAIL_BUYER = asUser('9b2f6a8e-0000-4000-8000-00000000000c', 'acheteur');
