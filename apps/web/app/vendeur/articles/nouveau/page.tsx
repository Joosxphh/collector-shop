import { randomUUID } from 'node:crypto';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { loginPath } from '@/lib/api';
import { listCategories, listMyShops } from '@/lib/catalog';
import { translator } from '@/lib/i18n';
import { getSessionUser } from '@/lib/session';
import { hasRole } from '@/lib/tokens';
import { ArticleForm } from './ArticleForm';

const t = translator('seller');

export const metadata: Metadata = { title: t('newArticleTitle') };

export default async function NewArticlePage() {
  const user = await getSessionUser();
  if (!user) {
    redirect(loginPath('/vendeur/articles/nouveau'));
  }
  if (!hasRole(user, 'vendeur')) {
    redirect('/vendeur');
  }
  const [shops, categories] = await Promise.all([listMyShops(), listCategories()]);
  return (
    <>
      <h1>{t('newArticleTitle')}</h1>
      <p className="lead">{t('newArticleIntro')}</p>
      {shops.length === 0 ? (
        <p>
          <Link href="/vendeur">{t('needShop')}</Link>
        </p>
      ) : (
        <ArticleForm
          shops={shops.map(({ id, name }) => ({ id, name }))}
          categories={categories}
          idempotencyKey={randomUUID()}
        />
      )}
    </>
  );
}
