import { moderationDataSourceOptions } from './database.config';

describe('moderationDataSourceOptions', () => {
  const url = 'postgresql://moderation_user:pwd@localhost:5433/collector';

  it('exige MODERATION_DATABASE_URL', () => {
    expect(() => moderationDataSourceOptions({})).toThrow('MODERATION_DATABASE_URL');
  });

  it('lit le schéma dans l’URL et le retire de l’URL transmise au pilote', () => {
    const options = moderationDataSourceOptions({ MODERATION_DATABASE_URL: `${url}?schema=autre` });
    expect(options).toMatchObject({ schema: 'autre', url });
  });

  it('utilise le schéma moderation par défaut, sans synchronize, migrations au démarrage', () => {
    const options = moderationDataSourceOptions({ MODERATION_DATABASE_URL: url });
    expect(options).toMatchObject({
      schema: 'moderation',
      synchronize: false,
      migrationsRun: true,
    });
  });

  it('permet de désactiver les migrations au démarrage', () => {
    const options = moderationDataSourceOptions({
      MODERATION_DATABASE_URL: url,
      MODERATION_DB_MIGRATIONS_RUN: 'false',
    });
    expect(options.migrationsRun).toBe(false);
  });
});
