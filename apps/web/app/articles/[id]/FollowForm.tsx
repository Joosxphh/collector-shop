'use client';

import { useActionState } from 'react';
import { FormMessages } from '@/components/FormMessages';
import { SubmitButton } from '@/components/SubmitButton';
import { IDLE } from '@/lib/action-state';
import { translator } from '@/lib/i18n';
import { toggleFollow } from './actions';

const t = translator('catalog');

export function FollowForm({ articleId, followed }: { articleId: string; followed: boolean }) {
  const [state, action] = useActionState(toggleFollow, IDLE);
  return (
    <form action={action} className="follow">
      <input type="hidden" name="articleId" value={articleId} />
      <input type="hidden" name="follow" value={String(!followed)} />
      <p className="muted" id="follow-hint">
        {followed ? t('followed') : t('followHint')}
      </p>
      <SubmitButton className={followed ? 'button secondary' : 'button'}>
        {followed ? t('unfollow') : t('follow')}
      </SubmitButton>
      <FormMessages state={state} />
    </form>
  );
}
