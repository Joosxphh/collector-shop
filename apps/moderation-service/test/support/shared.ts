/** Outils de test communs, définis dans catalog-service (conteneurs, bus, identités). */
export { startCatalogDatabase } from '../../../catalog-service/test/support/catalog-database';
export { EventBus } from '../../../catalog-service/test/support/event-bus';
export { eventually } from '../../../catalog-service/test/support/eventually';
export { SELLER } from '../../../catalog-service/test/support/identity';
export { Seed } from '../../../catalog-service/test/support/seed';
export * from '../../../catalog-service/test/support/toxiproxy';
export {
  CONTAINER_TIMEOUT,
  createTestApp as createCatalogApp,
  resetCatalog,
} from '../../../catalog-service/test/support/test-app';
