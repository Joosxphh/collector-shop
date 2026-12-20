'use client';

import type { ReactNode } from 'react';
import { useFormStatus } from 'react-dom';

/** Bouton d'envoi, désactivé pendant l'envoi pour éviter les doubles soumissions. */
export function SubmitButton({
  children,
  pendingLabel,
  className = 'button',
  ariaLabel,
}: {
  children: ReactNode;
  pendingLabel?: string;
  className?: string;
  ariaLabel?: string;
}) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={className} disabled={pending} aria-label={ariaLabel}>
      {pending && pendingLabel ? pendingLabel : children}
    </button>
  );
}
