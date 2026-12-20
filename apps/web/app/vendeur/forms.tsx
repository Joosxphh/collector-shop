'use client';

import { useActionState, useId } from 'react';
import { FormMessages } from '@/components/FormMessages';
import { SubmitButton } from '@/components/SubmitButton';
import { IDLE } from '@/lib/action-state';
import { translator } from '@/lib/i18n';
import { centsToInput } from '@/lib/money';
import { becomeSellerAction, changePriceAction, createShopAction } from './actions';

const t = translator('seller');
const common = translator('common');

/** US-02 : la charte du vendeur particulier et son acceptation. */
export function BecomeSellerForm({ version }: { version: string }) {
  const [state, action] = useActionState(becomeSellerAction, IDLE);
  return (
    <form action={action} className="panel" aria-describedby="charte">
      <h2>{t('becomeTitle')}</h2>
      <p>{t('becomeIntro')}</p>
      <section id="charte" className="charter" aria-labelledby="charte-titre">
        <h3 id="charte-titre">{t('charterTitle', { version })}</h3>
        <ol>
          <li>{t('charter1')}</li>
          <li>{t('charter2')}</li>
          <li>{t('charter3')}</li>
          <li>{t('charter4')}</li>
        </ol>
      </section>
      <p className="checkbox">
        <input type="checkbox" id="charter" name="charter" required />
        <label htmlFor="charter">{t('acceptCharter')}</label>
      </p>
      <FormMessages state={state} />
      <SubmitButton pendingLabel={t('becomeSubmitting')}>{t('becomeSubmit')}</SubmitButton>
    </form>
  );
}

export function CreateShopForm() {
  const [state, action] = useActionState(createShopAction, IDLE);
  return (
    <form action={action} className="panel stack">
      <h3>{t('createShopTitle')}</h3>
      <p className="field">
        <label htmlFor="shop-name">
          {t('shopName')} <span className="muted">({common('required')})</span>
        </label>
        <input id="shop-name" name="name" required maxLength={100} autoComplete="off" />
      </p>
      <p className="field">
        <label htmlFor="shop-description">{t('shopDescription')}</label>
        <textarea id="shop-description" name="description" maxLength={2000} rows={3} />
      </p>
      <FormMessages state={state} />
      <SubmitButton pendingLabel={common('saving')}>{t('createShop')}</SubmitButton>
    </form>
  );
}

/** US-09 : modification du prix d'un article publié. */
export function PriceForm({
  articleId,
  title,
  priceCents,
}: {
  articleId: string;
  title: string;
  priceCents: number;
}) {
  const [state, action] = useActionState(changePriceAction, IDLE);
  const id = useId();
  return (
    <form action={action} className="inline-form">
      <input type="hidden" name="articleId" value={articleId} />
      <label htmlFor={id}>{t('newPrice', { title })}</label>
      <input
        id={id}
        name="price"
        inputMode="decimal"
        defaultValue={centsToInput(priceCents)}
        required
        size={10}
      />
      <SubmitButton className="button secondary" pendingLabel={common('saving')}>
        {t('changePrice')}
      </SubmitButton>
      <FormMessages state={state} />
    </form>
  );
}
