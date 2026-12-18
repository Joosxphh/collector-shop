import { catalogDataSourceOptions } from './database.config';

describe('catalogDataSourceOptions', () => {
  const url = 'postgresql://catalog_user:pwd@localhost:5433/collector';

  it('exige CATALOG_DATABASE_URL', () => {
    expect(() => catalogDataSourceOptions({})).toThrow('CATALOG_DATABASE_URL');
  });

  it('lit le schéma dans l’URL et le retire de l’URL transmise au pilote', () => {
    const options = catalogDataSourceOptions({ CATALOG_DATABASE_URL: `${url}?schema=autre` });
    expect(options).toMatchObject({ schema: 'autre', url });
  });

  it('utilise le schéma catalog par défaut, sans synchronize, migrations au démarrage', () => {
    const options = catalogDataSourceOptions({ CATALOG_DATABASE_URL: url });
    expect(options).toMatchObject({ schema: 'catalog', synchronize: false, migrationsRun: true });
  });

  it('permet de désactiver les migrations au démarrage', () => {
    const options = catalogDataSourceOptions({
      CATALOG_DATABASE_URL: url,
      CATALOG_DB_MIGRATIONS_RUN: 'false',
    });
    expect(options.migrationsRun).toBe(false);
  });
});
