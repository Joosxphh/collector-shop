'use server';

import { revalidatePath } from 'next/cache';
import { type ActionState, IDLE, toFailure } from '@/lib/action-state';
import { translator } from '@/lib/i18n';
import { setFollowed } from '@/lib/notifications';
import { isUuid } from '@/lib/params';

const common = translator('common');

/** Suivre ou ne plus suivre le prix d'un article (US-12). */
export async function toggleFollow(_state: ActionState, form: FormData): Promise<ActionState> {
  const articleId = form.get('articleId');
  if (!isUuid(articleId)) {
    return IDLE;
  }
  try {
    await setFollowed(articleId, form.get('follow') === 'true');
  } catch (error) {
    return toFailure(error, common('errorText'));
  }
  revalidatePath(`/articles/${articleId}`);
  return IDLE;
}
