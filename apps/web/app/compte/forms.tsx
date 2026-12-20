'use client';

import { useActionState } from 'react';
import { FormMessages } from '@/components/FormMessages';
import { SubmitButton } from '@/components/SubmitButton';
import { IDLE } from '@/lib/action-state';
import { translator } from '@/lib/i18n';
import type { Category } from '@/lib/catalog';
import type { Preferences } from '@/lib/notifications';
import { markAsReadAction, saveInterestsAction, savePreferencesAction } from './actions';

const t = translator('buyer');
const common = translator('common');

export function InterestsForm({
  categories,
  followed,
}: {
  categories: Category[];
  followed: string[];
}) {
  const [state, action] = useActionState(saveInterestsAction, IDLE);
  if (categories.length === 0) {
    return <p>{t('noCategories')}</p>;
  }
  return (
    <form action={action} className="panel stack">
      <fieldset>
        <legend>{t('interestsLegend')}</legend>
        <ul className="checkboxes">
          {categories.map((category) => (
            <li key={category.id} className="checkbox">
              <input
                type="checkbox"
                id={`interet-${category.id}`}
                name="categoryId"
                value={category.id}
                defaultChecked={followed.includes(category.id)}
              />
              <label htmlFor={`interet-${category.id}`}>{category.name}</label>
            </li>
          ))}
        </ul>
      </fieldset>
      <FormMessages state={state} />
      <SubmitButton pendingLabel={common('saving')}>{common('save')}</SubmitButton>
    </form>
  );
}

const CHANNELS = ['inApp', 'email'] as const;

export function PreferencesForm({ preferences }: { preferences: Preferences }) {
  const [state, action] = useActionState(savePreferencesAction, IDLE);
  const groups = [
    { name: 'newArticle', legend: t('newArticleLegend') },
    { name: 'priceChange', legend: t('priceChangeLegend') },
  ] as const;
  return (
    <form action={action} className="panel stack">
      {groups.map((group) => (
        <fieldset key={group.name}>
          <legend>{group.legend}</legend>
          {CHANNELS.map((channel) => {
            const id = `${group.name}-${channel}`;
            return (
              <p key={channel} className="checkbox">
                <input
                  type="checkbox"
                  id={id}
                  name={`${group.name}.${channel}`}
                  defaultChecked={preferences[group.name][channel]}
                />
                <label htmlFor={id}>{t(channel)}</label>
              </p>
            );
          })}
        </fieldset>
      ))}
      <FormMessages state={state} />
      <SubmitButton pendingLabel={common('saving')}>{common('save')}</SubmitButton>
    </form>
  );
}

export function MarkAsReadForm({ id, title }: { id: string; title: string }) {
  const [state, action] = useActionState(markAsReadAction, IDLE);
  return (
    <form action={action}>
      <input type="hidden" name="id" value={id} />
      <SubmitButton className="button secondary small" ariaLabel={t('markAsReadLabel', { title })}>
        {t('markAsRead')}
      </SubmitButton>
      <FormMessages state={state} />
    </form>
  );
}
