'use server';

import { revalidatePath } from 'next/cache';
import { type ActionState, failure, IDLE, success, toFailure } from '@/lib/action-state';
import { translator } from '@/lib/i18n';
import {
  listInterests,
  markAsRead,
  type Preferences,
  setInterest,
  updatePreferences,
} from '@/lib/notifications';
import { isUuid } from '@/lib/params';

const common = translator('common');

/** US-10 : catégories cochées ; seules les différences sont envoyées. */
export async function saveInterestsAction(
  _state: ActionState,
  form: FormData,
): Promise<ActionState> {
  const wanted = new Set(form.getAll('categoryId').filter(isUuid));
  try {
    const current = new Set((await listInterests()).map((interest) => interest.categoryId));
    await Promise.all([
      ...[...wanted].filter((id) => !current.has(id)).map((id) => setInterest(id, true)),
      ...[...current].filter((id) => !wanted.has(id)).map((id) => setInterest(id, false)),
    ]);
  } catch (error) {
    return toFailure(error, common('errorText'));
  }
  revalidatePath('/compte/preferences');
  return success(common('saved'));
}

/** US-10 : canaux de chaque type de notification. */
export async function savePreferencesAction(
  _state: ActionState,
  form: FormData,
): Promise<ActionState> {
  const checked = (name: string) => form.get(name) === 'on';
  const preferences: Preferences = {
    newArticle: { inApp: checked('newArticle.inApp'), email: checked('newArticle.email') },
    priceChange: { inApp: checked('priceChange.inApp'), email: checked('priceChange.email') },
  };
  try {
    await updatePreferences(preferences);
  } catch (error) {
    return toFailure(error, common('errorText'));
  }
  revalidatePath('/compte/preferences');
  return success(common('saved'));
}

export async function markAsReadAction(_state: ActionState, form: FormData): Promise<ActionState> {
  const id = form.get('id');
  if (!isUuid(id)) {
    return failure(common('errorText'));
  }
  try {
    await markAsRead(id);
  } catch (error) {
    return toFailure(error, common('errorText'));
  }
  revalidatePath('/', 'layout');
  return IDLE;
}
