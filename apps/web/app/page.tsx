import { ArticleCard } from '@/components/ArticleCard';
import { Pagination } from '@/components/Pagination';
import { listArticles, listCategories } from '@/lib/catalog';
import { plural, translator } from '@/lib/i18n';
import { catalogParams } from '@/lib/params';

const t = translator('catalog');
const common = translator('common');

/** Catalogue public (US-04) : articles publiés, filtre par catégorie, pages de 12. */
export default async function CatalogPage({
  searchParams,
}: {
  searchParams: Promise<{ categorie?: string; page?: string; connexion?: string }>;
}) {
  const search = await searchParams;
  const { categoryId, page } = catalogParams(search);
  const [categories, articles] = await Promise.all([
    listCategories(),
    listArticles({ categoryId, page }),
  ]);
  return (
    <>
      {search.connexion === 'echec' && (
        <p role="alert" className="notice error">
          {common('loginError')}
        </p>
      )}
      <h1>{t('title')}</h1>
      <p className="lead">{t('intro')}</p>
      <form method="get" className="filters" role="search">
        <label htmlFor="categorie">{t('categoryLabel')}</label>
        <select id="categorie" name="categorie" defaultValue={categoryId ?? ''}>
          <option value="">{t('allCategories')}</option>
          {categories.map((category) => (
            <option key={category.id} value={category.id}>
              {category.name}
            </option>
          ))}
        </select>
        <button type="submit" className="button secondary">
          {t('applyFilter')}
        </button>
      </form>
      <p className="muted">{plural(t, 'results', articles.total)}</p>
      {articles.items.length === 0 ? (
        <p>{t('empty')}</p>
      ) : (
        <ul className="grid" aria-label={t('title')}>
          {articles.items.map((article) => (
            <li key={article.id}>
              <ArticleCard article={article} />
            </li>
          ))}
        </ul>
      )}
      <Pagination
        page={articles.page}
        totalPages={articles.totalPages}
        basePath="/"
        params={{ categorie: categoryId }}
      />
    </>
  );
}
