import type { Metadata } from 'next';
import { listCategories } from '@/lib/catalog';
import { translator } from '@/lib/i18n';
import { getPreferences, listInterests } from '@/lib/notifications';
import { InterestsForm, PreferencesForm } from '../forms';

const t = translator('buyer');

export const metadata: Metadata = { title: t('navPreferences') };

/** US-10 : centres d'intérêt et préférences de notification. */
export default async function PreferencesPage() {
  const [categories, interests, preferences] = await Promise.all([
    listCategories(),
    listInterests(),
    getPreferences(),
  ]);
  return (
    <>
      <h1>{t('interestsTitle')}</h1>
      <p className="lead">{t('interestsIntro')}</p>
      <InterestsForm
        categories={categories}
        followed={interests.map((interest) => interest.categoryId)}
      />
      <h2>{t('preferencesTitle')}</h2>
      <PreferencesForm preferences={preferences} />
    </>
  );
}
