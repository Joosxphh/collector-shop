// Test de charge du catalogue public (US-04) : liste des articles, filtre par catégorie, fiche
// d'un article, par la gateway et par l'application web. Documentation : docs/deploiement.md.
//
// Montée progressive jusqu'à 100 utilisateurs virtuels ; seuils : p95 < 300 ms et moins de 1 %
// d'erreurs. Le test échoue (code de sortie 99) si un seuil n'est pas tenu.
//
//   docker run --rm --network host -v "$PWD/tests/load:/scripts:ro" grafana/k6:2.4.0 \
//     run /scripts/catalogue.js
//   BASE_URL : adresse de la gateway (défaut http://localhost:8080, le labo k3d).
// Sur la pile locale, avec services et données : pnpm --filter @collector/web test:load
import { check, group, sleep } from 'k6';
import http from 'k6/http';

const BASE_URL = (__ENV.BASE_URL || 'http://localhost:8080').replace(/\/+$/, '');
// Application web, si elle n'est pas derrière la même adresse (pile locale).
const WEB_URL = (__ENV.WEB_URL || BASE_URL).replace(/\/+$/, '');
const API = `${BASE_URL}/api/catalog`;

export const options = {
  scenarios: {
    visiteurs: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '30s', target: 20 },
        { duration: '1m', target: 50 },
        { duration: '1m', target: 100 },
        // Palier à 100 : laisse aux HPA le temps d'ajouter des pods, et au test de les mesurer.
        { duration: '2m', target: 100 },
        { duration: '30s', target: 0 },
      ],
      gracefulRampDown: '10s',
    },
  },
  thresholds: {
    http_req_duration: ['p(95)<300'],
    http_req_failed: ['rate<0.01'],
    checks: ['rate>0.99'],
  },
  // Résumé par page visitée (étiquette name) en plus du total.
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'max'],
};

/** Articles et catégories publiés, relevés une fois avant le test. */
export function setup() {
  const articles = http.get(`${API}/articles`);
  const categories = http.get(`${API}/categories`);
  if (articles.status !== 200 || categories.status !== 200) {
    throw new Error(`catalogue injoignable sur ${API} : ${articles.status} / ${categories.status}`);
  }
  const ids = articles.json('items').map((article) => article.id);
  if (ids.length === 0) {
    throw new Error('catalogue vide : publier au moins un article (infra/k8s/lab/test-auth.sh)');
  }
  return { ids, categoryIds: categories.json().map((category) => category.id) };
}

/** Choix aléatoire dans une liste non vide. */
function pick(values) {
  return values[Math.floor(Math.random() * values.length)];
}

/** Parcours d'un visiteur : catalogue, filtre, fiche d'article ; une pause entre chaque page. */
export default function visit(data) {
  group('API du catalogue', () => {
    const list = http.get(`${API}/articles`, { tags: { name: 'GET /api/catalog/articles' } });
    check(list, { 'liste : 200': (r) => r.status === 200 });

    if (data.categoryIds.length > 0) {
      const filtered = http.get(`${API}/articles?categoryId=${pick(data.categoryIds)}`, {
        tags: { name: 'GET /api/catalog/articles?categoryId' },
      });
      check(filtered, { 'filtre : 200': (r) => r.status === 200 });
    }

    const detail = http.get(`${API}/articles/${pick(data.ids)}`, {
      tags: { name: 'GET /api/catalog/articles/:id' },
    });
    check(detail, { 'fiche : 200': (r) => r.status === 200 });
  });
  sleep(1);

  group('Pages web', () => {
    const home = http.get(`${WEB_URL}/`, { tags: { name: 'GET / (catalogue)' } });
    check(home, { 'page catalogue : 200': (r) => r.status === 200 });

    const article = http.get(`${WEB_URL}/articles/${pick(data.ids)}`, {
      tags: { name: 'GET /articles/:id (fiche)' },
    });
    check(article, { 'page article : 200': (r) => r.status === 200 });
  });
  sleep(1);
}
