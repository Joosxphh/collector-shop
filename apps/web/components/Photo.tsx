'use client';

import { useState } from 'react';
import { translator } from '@/lib/i18n';

const t = translator('common');

/**
 * Photo d'une annonce, hébergée par le vendeur (adresse https quelconque) : pas d'optimisation
 * d'image, et un remplaçant si elle ne se charge pas.
 */
export function Photo({ src, alt, className }: { src?: string; alt: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return (
      <div className={`photo-placeholder ${className ?? ''}`} role="img" aria-label={alt}>
        {t('noPhoto')}
      </div>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- photos externes non optimisées
    <img src={src} alt={alt} className={className} loading="lazy" onError={() => setFailed(true)} />
  );
}
