'use client';

import { translator } from '@/lib/i18n';

const t = translator('common');

/** Erreur d'une page (service indisponible) : message en français et nouvel essai. */
export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <div role="alert">
      <h1>{t('errorTitle')}</h1>
      <p>{t('errorText')}</p>
      <button type="button" className="button" onClick={reset}>
        {t('retry')}
      </button>
    </div>
  );
}
