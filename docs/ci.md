# Pipeline d'intégration continue

Le pipeline est défini dans [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) (GitHub Actions). Il s'exécute :

- sur chaque **pull request** vers `develop` ou `main` ;
- sur chaque **push** vers `develop` ou `main` (donc après chaque fusion).

Une nouvelle exécution sur la même branche ou la même PR annule la précédente. La publication des images sur GHCR fait l'objet d'un workflow à part, [`.github/workflows/images.yml`](../.github/workflows/images.yml), décrit dans [`deploiement.md`](deploiement.md). Une PR n'est fusionnée que si tous les jobs sont verts (voir le flux Git dans le [README](../README.md#flux-git)).

## Schéma des jobs

```mermaid
flowchart LR
  evt(["pull request ou push<br/>develop, main"])

  subgraph q["quality"]
    q1["pnpm install<br/>(cache pnpm)"] --> q2["ESLint"] --> q3["Prettier<br/>format:check"] --> q4["TypeScript<br/>typecheck"]
  end

  subgraph t["tests"]
    t1["pnpm test:cov<br/>Jest unitaires + intégration"] --> t2[/"artefact coverage-lcov"/]
  end

  subgraph s["sonarcloud (PR, push develop)"]
    s1["SonarScanner<br/>+ couverture lcov"] --> s2{"quality gate"}
  end

  subgraph sec["security"]
    g["Gitleaks<br/>historique Git"]
    a["pnpm audit<br/>niveau critical"]
    tf["Trivy fs<br/>CRITICAL"]
    ti["Trivy image<br/>catalog, moderation, notification et web, CRITICAL"]
  end

  subgraph c["contracts"]
    c1["producteurs contre pacts/"] --> c2["consommateurs<br/>régénèrent pacts/"] --> c3{"pacts/ à jour ?"}
  end

  subgraph b["build"]
    b1["pnpm build<br/>tous les paquets"]
  end

  subgraph e["e2e"]
    e1["pile docker compose<br/>projet collector-e2e"] --> e2["Playwright (Chrome)<br/>parcours + axe"] --> e3["OWASP ZAP<br/>baseline"]
  end

  evt --> q & t & sec & c
  q --> b & e
  t2 -- "PR ou push develop<br/>(ignoré sur push main)" --> s1
```

| Job          | Dépend de | Bloquant si                                                                                                                 |
| ------------ | --------- | --------------------------------------------------------------------------------------------------------------------------- |
| `quality`    | aucun     | erreur ESLint, fichier mal formaté, erreur de typage                                                                        |
| `tests`      | aucun     | un test échoue                                                                                                              |
| `sonarcloud` | `tests`   | la quality gate SonarCloud n'est pas au vert (PR et push vers `develop` seulement)                                          |
| `security`   | aucun     | secret détecté, vulnérabilité critique dans les dépendances, l'image ou la config                                           |
| `contracts`  | aucun     | un producteur ne respecte plus un contrat, ou `pacts/` n'est pas à jour                                                     |
| `build`      | `quality` | un paquet ne compile pas (services NestJS, application Next.js, contrats partagés)                                          |
| `e2e`        | `quality` | un parcours de bout en bout échoue, axe détecte une violation d'accessibilité, ou ZAP une alerte High ou une règle en échec |

`quality`, `tests`, `security` et `contracts` démarrent en parallèle ; `build` attend `quality` (inutile de construire un code qui ne passe pas le lint ni le typage) et `sonarcloud` attend les rapports de couverture de `tests`.

## Rôle de chaque outil et indicateur mesuré

| Outil                          | Job          | Rôle                                                                                                                                                    | Indicateur qualité mesuré                                                                                                                                                        |
| ------------------------------ | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **ESLint**                     | `quality`    | Règles de code TypeScript et Next.js (variables inutilisées, mauvaises pratiques React, etc.)                                                           | Respect des conventions de code : nombre d'erreurs de lint (doit être nul)                                                                                                       |
| **Prettier**                   | `quality`    | Formatage uniforme du code et de la documentation                                                                                                       | Conformité du formatage (aucun fichier non formaté)                                                                                                                              |
| **TypeScript** (`tsc`)         | `quality`    | Vérification des types de tous les paquets, sans compilation                                                                                            | Correction du typage : nombre d'erreurs de type (doit être nul)                                                                                                                  |
| **Vitest** (+ Testing Library) | `tests`      | Tests unitaires de l'application web : composants, pages, actions serveur, session et OIDC (`apps/web/**/*.spec.ts(x)`)                                 | **Couverture de code** de l'application web (rapport lcov pour SonarCloud)                                                                                                       |
| **Playwright** (+ axe-core)    | `e2e`        | Parcours principaux dans Chrome, de bout en bout, avec le vrai Keycloak et la gateway Envoy                                                             | Taux de réussite des parcours ; **accessibilité** (règles WCAG 2.1 A et AA vérifiées par axe)                                                                                    |
| **OWASP ZAP** (baseline)       | `e2e`        | Scan passif de l'application sur la pile de bout en bout, règles versionnées dans `tests/security/zap/rules.tsv` ([`security/zap.md`](security/zap.md)) | **Vulnérabilités** : alertes de risque High (doivent être nulles) ; en-têtes de sécurité (non-régression)                                                                        |
| **Jest** (+ supertest)         | `tests`      | Tests unitaires (`src/**/*.spec.ts`) et d'intégration (`test/**`) de chaque paquet                                                                      | **Couverture de code** (lignes, branches, fonctions) et taux de réussite des tests                                                                                               |
| **Pact**                       | `contracts`  | Contrats des événements entre services, sans broker ni base ([`tests/contrats.md`](tests/contrats.md))                                                  | Compatibilité entre producteurs et consommateurs : nombre de contrats rompus (doit être nul)                                                                                     |
| **SonarCloud**                 | `sonarcloud` | Analyse statique de tout le code (TypeScript, Dockerfile, manifestes Kubernetes) et suivi dans le temps                                                 | **Dette technique** (code smells, temps de remédiation), bugs, vulnérabilités et points sensibles de sécurité, **couverture** et duplication, en particulier sur le nouveau code |
| **Gitleaks**                   | `security`   | Recherche de secrets (clés, jetons, mots de passe) dans tout l'historique Git                                                                           | **Vulnérabilités** : nombre de secrets exposés (doit être nul)                                                                                                                   |
| **pnpm audit**                 | `security`   | Comparaison des dépendances de `pnpm-lock.yaml` avec la base d'avis de sécurité npm                                                                     | **Vulnérabilités** des dépendances par niveau de sévérité ; échec sur `critical`                                                                                                 |
| **Trivy** (fs)                 | `security`   | Analyse du dépôt : dépendances (lockfile), secrets, erreurs de configuration (Dockerfile, Kubernetes)                                                   | **Vulnérabilités** (CVE) et mauvaises configurations de sécurité ; échec sur `CRITICAL`                                                                                          |
| **Trivy** (image)              | `security`   | Analyse des images Docker des trois services et de l'application web : paquets du système (Alpine) et dépendances Node embarquées                       | **Vulnérabilités** (CVE) de ce qui part réellement en production ; échec sur `CRITICAL`                                                                                          |
| **pnpm build**                 | `build`      | Compilation de tous les paquets (`nest build`, `next build`, `tsc`)                                                                                     | Capacité à livrer : le code compile et produit ses artefacts                                                                                                                     |

### Synthèse par indicateur

| Indicateur         | Mesuré par                                                                                     | Où le consulter                                                     |
| ------------------ | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Couverture de code | Jest (rapports lcov), puis SonarCloud (global et nouveau code)                                 | artefact `coverage-lcov` de l'exécution, tableau de bord SonarCloud |
| Dette technique    | SonarCloud (code smells, ratio de dette, note de maintenabilité)                               | tableau de bord SonarCloud                                          |
| Vulnérabilités     | SonarCloud (code), Gitleaks (secrets), pnpm audit et Trivy (dépendances, image, configuration) | journaux du job `security`, tableau de bord SonarCloud              |
| Conformité du code | ESLint, Prettier, TypeScript                                                                   | journaux du job `quality`                                           |

## Détails

### Couverture et SonarCloud

- `pnpm test:cov` lance `jest --coverage` dans chaque paquet qui a des tests (`apps/catalog-service`, `apps/moderation-service`, `apps/notification-service`, `packages/auth`, `packages/contracts`, `packages/database`, `packages/messaging`, `packages/metrics`, `packages/openapi`) et `vitest run --coverage` dans `apps/web`.
- Le test d'acceptation d'US-02 (`apps/catalog-service/test/us-02-become-seller.integration.spec.ts`) démarre un Keycloak jetable (Testcontainers) qui importe `infra/keycloak/realm-collector.json` : les droits du compte de service sont ceux du realm réel.
- Les tests de propriétés de `moderation-service` (fast-check) font partie de ces tests ; règles, contre-exemples et rejeu d'un échec dans [`tests/proprietes.md`](tests/proprietes.md).
- Le rapporteur lcov est configuré avec `projectRoot: "../.."` (config `jest` de chaque `package.json`) : les chemins des fichiers sont relatifs à la racine du dépôt (`apps/catalog-service/src/...`). Sans cela, SonarCloud ne pourrait pas distinguer `src/app.module.ts` d'un service à l'autre.
- Les rapports sont publiés en artefact `coverage-lcov` (conservé 14 jours), puis récupérés par le job `sonarcloud`.
- La configuration de l'analyse est dans [`sonar-project.properties`](../sonar-project.properties) : organisation `joosxphh`, projet `Joosxphh_collector-shop`, sources, tests, chemins des rapports lcov.
- `sonar.qualitygate.wait=true` fait attendre au job le résultat de la quality gate (« Sonar way ») et le fait échouer si elle n'est pas au vert : c'est ce qui la rend **bloquante**.
- **Branches analysées** : le plan gratuit de SonarCloud n'analyse que la branche principale du projet et les pull requests. La branche principale du projet SonarCloud est `develop` : le job s'exécute sur chaque PR et sur chaque push vers `develop`, et le nouveau code d'une PR est comparé à `develop`. Il est ignoré sur les push vers `main`, qui ne reçoit que des fusions de `develop` déjà analysées (une analyse de `main` serait de toute façon refusée par le plan gratuit). Un job ignoré compte comme réussi pour les vérifications requises d'une PR.
- Le jeton est le secret de dépôt `SONAR_TOKEN`. Il n'est pas transmis aux PR venant d'un fork : pour elles, le job est ignoré.

### Sécurité

- **Gitleaks** s'exécute dans son image officielle, figée par digest, sur l'historique complet (`fetch-depth: 0`). Les secrets éventuels sont masqués dans les journaux (`--redact`). Les exceptions, précises et justifiées, sont dans [`.gitleaks.toml`](../.gitleaks.toml) (règles par défaut étendues) : par exemple l'identifiant public du rôle `vendeur`, un UUID que la règle `generic-api-key` prenait pour une clé.
- **pnpm audit** n'échoue que sur une vulnérabilité de niveau `critical` ; les niveaux inférieurs sont affichés dans le journal.
- **Trivy** (v0.77.0) analyse le dépôt, puis les images `catalog-service`, `moderation-service`, `notification-service` et `web` construites dans le job, et échoue sur toute vulnérabilité `CRITICAL`, corrigée ou non.
- Les quatre contrôles s'exécutent même si l'un d'eux échoue (`if: !cancelled()`), pour avoir tous les résultats en une exécution.

### Tests de bout en bout

- Le job `e2e` démarre la pile de `docker-compose.yml` sous le projet `collector-e2e`, avec les ports de [`apps/web/e2e/e2e.env`](../apps/web/e2e/e2e.env) : PostgreSQL, RabbitMQ, Keycloak (realm du dépôt), Mailpit et la gateway Envoy ([`infra/envoy/envoy.yaml`](../infra/envoy/envoy.yaml)), qui valide les JWT comme la Gateway du labo.
- Playwright ([`apps/web/playwright.config.ts`](../apps/web/playwright.config.ts)) lance les trois services et l'application web, puis enchaîne les parcours dans Chrome : inscription (US-01), refus d'une API sans jeton, activation du rôle vendeur (US-02), boutique et soumission d'articles, publication ou rejet par la modération, catalogue filtré, suivi du prix et notifications, navigation au clavier et déconnexion. Chaque page principale passe les règles WCAG 2.1 A et AA d'axe.
- En cas d'échec, le rapport et les traces Playwright sont publiés en artefact `playwright-report`.
- Après les parcours, `pnpm --filter @collector/web test:zap` relance services et application de la même façon ([`playwright.zap.config.ts`](../apps/web/playwright.zap.config.ts)) et lance un scan OWASP ZAP baseline de l'application : le job échoue sur toute alerte de risque High et sur les règles en `FAIL` de [`tests/security/zap/rules.tsv`](../tests/security/zap/rules.tsv). Le rapport est publié en artefact `zap-baseline` ; méthode et justifications dans [`security/zap.md`](security/zap.md). ZAP démarre sans mise à jour en ligne (`-silent`).

### Étage de nuit

Un workflow à part, [`nightly.yml`](../.github/workflows/nightly.yml), lance chaque nuit les contrôles trop longs pour une PR. Il ne bloque aucune fusion.

| Job          | Contrôle                                                                                                                | Échec si                                        | Activation                         |
| ------------ | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | ---------------------------------- |
| `mutation`   | Tests de mutation (StrykerJS) du code critique ([`tests/mutation.md`](tests/mutation.md))                               | un périmètre est sous 85 %                      | toujours                           |
| `resilience` | Pannes de PostgreSQL, RabbitMQ et SMTP injectées par Toxiproxy ([`tests/resilience.md`](tests/resilience.md))           | un comportement attendu n'est pas tenu          | variable `NIGHTLY_RESILIENCE=true` |
| `k6`         | Charge du catalogue jusqu'à 100 utilisateurs sur la pile de bout en bout ([`catalogue.js`](../tests/load/catalogue.js)) | p95 d'au moins 300 ms, ou 1 % d'erreurs ou plus | variable `NIGHTLY_K6=true`         |

Pour `k6`, l'application web tourne en deux processus, comme les deux pods au minimum dans le cluster : un seul processus Next.js sature sur 100 utilisateurs (p95 de 521 ms sur le poste de développement, alors que l'API répond en moins de 60 ms).

Les variables sont celles du dépôt (`gh variable set`). GitHub ne lance un workflow planifié que depuis la branche par défaut, `develop` ; pour une autre branche : `gh workflow run nightly.yml --ref <branche>`.

### Bonnes pratiques appliquées

- **Versions figées** : chaque action est référencée par le SHA de son commit, la version en commentaire (`actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1`). Un tag peut être déplacé vers un code malveillant, un SHA non. Les outils lancés hors action le sont aussi : Gitleaks par digest d'image, Trivy par numéro de version.
- **Permissions minimales** : le jeton `GITHUB_TOKEN` n'a que `contents: read`, et `actions/checkout` ne conserve pas les identifiants (`persist-credentials: false`).
- **Cache** : le magasin pnpm est mis en cache par `actions/setup-node` (clé dérivée de `pnpm-lock.yaml`) ; `pnpm install --frozen-lockfile` refuse un lockfile désynchronisé.
- **Délais** : chaque job a un `timeout-minutes` pour ne pas bloquer un runner.

## Reproduire en local

```bash
pnpm install --frozen-lockfile
pnpm lint && pnpm format:check && pnpm typecheck   # quality
pnpm test:cov                                       # tests
pnpm test:contract                                  # contracts
pnpm build                                          # build
apps/web/e2e/stack.sh up && pnpm --filter @collector/web test:e2e   # e2e (puis stack.sh down)
pnpm --filter @collector/web test:zap                                # scan ZAP, même pile (Docker)
pnpm test:resilience                                # résilience, étage de nuit (Docker)
pnpm --filter @collector/web test:load               # charge k6, étage de nuit (même pile que e2e)
pnpm audit --audit-level critical                   # security (dépendances)
docker run --rm -v "$PWD:/repo:ro" ghcr.io/gitleaks/gitleaks:v8.30.1 git /repo --redact
docker run --rm -v "$PWD:/src:ro" aquasec/trivy:0.77.0 fs --severity CRITICAL --exit-code 1 /src
```

## Mettre à jour une action

1. Relever la dernière version : `gh api repos/<propriétaire>/<action>/releases/latest --jq .tag_name`.
2. Relever le SHA du commit correspondant : `gh api repos/<propriétaire>/<action>/commits/<tag> --jq .sha`.
3. Remplacer le SHA et le commentaire de version dans `ci.yml`, puis vérifier le workflow (par exemple avec `actionlint`).
