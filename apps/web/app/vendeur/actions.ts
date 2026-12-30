'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { type ActionState, failure, formValues, success, toFailure } from '@/lib/action-state';
import { becomeSeller, changePrice, createShop, submitArticle } from '@/lib/catalog';
import { translator } from '@/lib/i18n';
import { parseEuros } from '@/lib/money';
import { refreshTokens } from '@/lib/oidc';
import { isUuid } from '@/lib/params';
import { getIdToken, getRefreshToken, storeSession } from '@/lib/session';

const t = translator('seller');
const common = translator('common');
const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

/**
 * US-02 : acceptation de la charte, puis nouveau jeton pour que le rôle vendeur soit pris en
 * compte tout de suite (le jeton en cours a été émis sans lui).
 */
export async function becomeSellerAction(
  _state: ActionState,
  form: FormData,
): Promise<ActionState> {
  if (form.get('charter') !== 'on') {
    return failure(t('charterRequired'));
  }
  try {
    await becomeSeller();
    const refreshToken = await getRefreshToken();
    if (refreshToken) {
      const idToken = (await getIdToken()) ?? undefined;
      await storeSession(await refreshTokens(refreshToken, { accessToken: '', idToken }));
    }
  } catch (error) {
    const state = toFailure(error, common('errorText'));
    return failure(t('becomeError', { message: state.messages.join(' ') }));
  }
  redirect('/vendeur?bienvenue=1');
}

export async function createShopAction(_state: ActionState, form: FormData): Promise<ActionState> {
  const description = text(form, 'description');
  try {
    await createShop({ name: text(form, 'name'), ...(description ? { description } : {}) });
  } catch (error) {
    return toFailure(error, common('errorText'));
  }
  revalidatePath('/vendeur');
  return success(t('shopCreated'));
}

/** US-06 : soumission d'un article ; les montants sont saisis en euros. */
export async function submitArticleAction(
  _state: ActionState,
  form: FormData,
): Promise<ActionState> {
  const priceCents = parseEuros(text(form, 'price'));
  const shippingCents = parseEuros(text(form, 'shipping') || '0');
  // Clé propre à ce formulaire : un nouvel envoi après une erreur ne crée pas de second article.
  const idempotencyKey = text(form, 'idempotencyKey') || undefined;
  const errors = [
    ...(priceCents === null ? [t('invalidAmount', { field: t('price') })] : []),
    ...(shippingCents === null ? [t('invalidAmount', { field: t('shipping') })] : []),
  ];
  if (priceCents === null || shippingCents === null) {
    return { ...failure(...errors), values: formValues(form) };
  }
  try {
    await submitArticle(
      {
        shopId: text(form, 'shopId'),
        categoryId: text(form, 'categoryId'),
        title: text(form, 'title'),
        description: text(form, 'description'),
        priceCents,
        shippingCents,
        photoUrls: text(form, 'photoUrls')
          .split(/\s+/)
          .filter((url) => url.length > 0),
      },
      idempotencyKey,
    );
  } catch (error) {
    return { ...toFailure(error, common('errorText')), values: formValues(form) };
  }
  revalidatePath('/vendeur');
  redirect('/vendeur?soumis=1');
}

/** US-09 : nouveau prix d'un article publié. */
export async function changePriceAction(_state: ActionState, form: FormData): Promise<ActionState> {
  const articleId = form.get('articleId');
  const priceCents = parseEuros(text(form, 'price'));
  if (!isUuid(articleId)) {
    return failure(common('errorText'));
  }
  if (priceCents === null) {
    return failure(t('invalidAmount', { field: t('price') }));
  }
  try {
    await changePrice(articleId, priceCents);
  } catch (error) {
    return toFailure(error, common('errorText'));
  }
  revalidatePath('/vendeur');
  return success(t('priceChanged'));
}
