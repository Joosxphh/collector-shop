'use client';

import { useActionState, useEffect, useState } from 'react';
import { FormMessages } from '@/components/FormMessages';
import { SubmitButton } from '@/components/SubmitButton';
import { IDLE } from '@/lib/action-state';
import { translator } from '@/lib/i18n';
import { submitArticleAction } from '../../actions';

const t = translator('seller');
const common = translator('common');

interface Option {
  id: string;
  name: string;
}

function Required() {
  return <span className="muted"> ({common('required')})</span>;
}

/** US-06 : formulaire de soumission d'un article. */
export function ArticleForm({
  shops,
  categories,
  idempotencyKey,
}: {
  shops: Option[];
  categories: Option[];
  /** Clé de départ, générée avec la page (formulaire utilisable sans JavaScript). */
  idempotencyKey: string;
}) {
  const [state, action] = useActionState(submitArticleAction, IDLE);
  // Une clé par ouverture du formulaire, renvoyée telle quelle à chaque nouvel essai. Celle de
  // la page ne suffit pas : le bouton Précédent réaffiche la page en cache, et un second article
  // envoyé avec la clé du premier serait ignoré.
  const [key, setKey] = useState(idempotencyKey);
  useEffect(() => {
    // Absente hors contexte sécurisé (HTTP, sauf localhost) : la clé de la page reste utilisée.
    if (typeof crypto.randomUUID === 'function') {
      setKey(crypto.randomUUID());
    }
  }, []);
  const value = (name: string) => state.values?.[name];
  return (
    <form action={action} className="panel stack">
      <FormMessages state={state} id="erreurs" />
      <input type="hidden" name="idempotencyKey" value={value('idempotencyKey') ?? key} readOnly />
      <p className="field">
        <label htmlFor="shopId">
          {t('shop')}
          <Required />
        </label>
        <select id="shopId" name="shopId" required defaultValue={value('shopId') ?? shops[0]?.id}>
          {shops.map((shop) => (
            <option key={shop.id} value={shop.id}>
              {shop.name}
            </option>
          ))}
        </select>
      </p>
      <p className="field">
        <label htmlFor="categoryId">
          {t('category')}
          <Required />
        </label>
        <select id="categoryId" name="categoryId" required defaultValue={value('categoryId') ?? ''}>
          <option value="" disabled>
            {t('chooseCategory')}
          </option>
          {categories.map((category) => (
            <option key={category.id} value={category.id}>
              {category.name}
            </option>
          ))}
        </select>
      </p>
      <p className="field">
        <label htmlFor="title">
          {t('articleTitle')}
          <Required />
        </label>
        <input id="title" name="title" required maxLength={120} defaultValue={value('title')} />
      </p>
      <p className="field">
        <label htmlFor="description">
          {t('articleDescription')}
          <Required />
        </label>
        <textarea
          id="description"
          name="description"
          required
          maxLength={5000}
          rows={6}
          defaultValue={value('description')}
          aria-describedby="description-aide"
        />
        <span id="description-aide" className="hint">
          {t('descriptionHint')}
        </span>
      </p>
      <div className="row">
        <p className="field">
          <label htmlFor="price">
            {t('price')}
            <Required />
          </label>
          <input
            id="price"
            name="price"
            inputMode="decimal"
            required
            aria-describedby="montant-aide"
            defaultValue={value('price')}
          />
        </p>
        <p className="field">
          <label htmlFor="shipping">{t('shipping')}</label>
          <input
            id="shipping"
            name="shipping"
            inputMode="decimal"
            defaultValue={value('shipping') ?? '0'}
            aria-describedby="montant-aide"
          />
        </p>
      </div>
      <span id="montant-aide" className="hint">
        {t('amountHint')}
      </span>
      <p className="field">
        <label htmlFor="photoUrls">
          {t('photoUrls')}
          <Required />
        </label>
        <textarea
          id="photoUrls"
          name="photoUrls"
          required
          rows={3}
          aria-describedby="photos-aide"
          defaultValue={value('photoUrls')}
        />
        <span id="photos-aide" className="hint">
          {t('photoUrlsHint')}
        </span>
      </p>
      <SubmitButton pendingLabel={common('saving')}>{t('submitArticle')}</SubmitButton>
    </form>
  );
}
