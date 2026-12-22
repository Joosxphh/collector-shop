import { notificationDataSourceOptions } from './database.config';

const URL_BASE = 'postgresql://notification_user:pwd@localhost:5433/collector';

describe('notificationDataSourceOptions', () => {
  it('exige NOTIFICATION_DATABASE_URL', () => {
    expect(() => notificationDataSourceOptions({})).toThrow('NOTIFICATION_DATABASE_URL');
  });

  it('lit le schéma dans l’URL et le retire de la chaîne de connexion', () => {
    expect(
      notificationDataSourceOptions({ NOTIFICATION_DATABASE_URL: `${URL_BASE}?schema=autre` }),
    ).toMatchObject({ url: URL_BASE, schema: 'autre', migrationsRun: true, synchronize: false });
  });

  it('utilise le schéma notification par défaut et permet de ne pas migrer', () => {
    expect(
      notificationDataSourceOptions({
        NOTIFICATION_DATABASE_URL: URL_BASE,
        NOTIFICATION_DB_MIGRATIONS_RUN: 'false',
      }),
    ).toMatchObject({ schema: 'notification', migrationsRun: false });
  });
});
