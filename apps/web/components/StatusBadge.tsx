import type { ArticleStatus } from '@/lib/catalog';
import { type MessageKey, translator } from '@/lib/i18n';

const t = translator('seller');

/** Statut de modération d'un article (US-07), en toutes lettres. */
export function StatusBadge({ status }: { status: ArticleStatus }) {
  return (
    <span className={`badge status-${status.toLowerCase()}`}>
      {t(`status${status}` as MessageKey<'seller'>)}
    </span>
  );
}

/** Motif de rejet en clair ; un motif inconnu de l'application est affiché tel quel. */
export function reasonLabel(reason: string): string {
  const key = `reason${reason}` as MessageKey<'seller'>;
  const label = t(key);
  return label === key ? reason : label;
}
