# Collector.shop

[![CI](https://github.com/Joosxphh/collector-shop/actions/workflows/ci.yml/badge.svg?branch=develop)](https://github.com/Joosxphh/collector-shop/actions/workflows/ci.yml?query=branch%3Adevelop)
[![Quality Gate SonarCloud](https://sonarcloud.io/api/project_badges/measure?project=Joosxphh_collector-shop&branch=develop&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=Joosxphh_collector-shop&branch=develop)

Place de marché d'objets de collection entre particuliers. Ce dépôt contient le POC microservices du projet : trois services NestJS, une application web Next.js et des contrats d'événements partagés, réunis dans un monorepo pnpm.

## Structure

```text
collector-shop/
├── apps/
│   ├── catalog-service/        # Service catalogue (NestJS, port 3001)
│   ├── moderation-service/     # Service modération (NestJS, port 3002)
│   ├── notification-service/   # Service notifications (NestJS, port 3003)
│   └── web/                    # Application web (Next.js App Router, port 3000)
├── packages/
│   ├── auth/                   # Identité transmise par la gateway et contrôle des rôles (services NestJS)
│   ├── contracts/              # Constantes et types des événements RabbitMQ
│   ├── database/               # Délais PostgreSQL, réponses 503, sonde /health/ready (services NestJS)
│   ├── messaging/              # Connexion RabbitMQ, outbox et consommateurs (services NestJS)
│   ├── metrics/                # Métriques Prometheus des requêtes HTTP (services NestJS)
│   └── openapi/                # Description OpenAPI des services, générée hors ligne (scan ZAP)
├── infra/
│   ├── argocd/                 # Argo CD : values, projet, modèle d'Application (staging, production)
│   ├── docker/postgres/        # Script d'initialisation PostgreSQL
│   ├── aws/                    # Staging et production sur EKS : up.sh, down.sh, load-test.sh, zap-scan.sh
│   ├── helm/collector/         # Chart Helm des quatre applications (labo, staging, production)
│   ├── k8s/lab/                # Labo Kubernetes local (k3d) des expérimentations COL-29 et COL-30
│   ├── monitoring/             # kube-prometheus-stack, tableau de bord Grafana, alertes
│   └── terraform/aws/          # VPC et cluster EKS (AWS Academy Learner Lab)
├── pacts/                      # Contrats des événements entre services (Pact, générés)
├── tests/
│   ├── resilience/             # Tests de résilience : configuration Jest (pannes Toxiproxy)
│   ├── load/                   # Tests de charge k6
│   ├── contract/               # Tests de contrat : configuration Jest, aides Pact
│   ├── mutation/               # Tests de mutation : ordre des tests, mutants équivalents
│   └── security/zap/           # Scans OWASP ZAP : règles de la CI, authentification par jeton
├── docs/
│   ├── strategie-de-test.md    # Stratégie de test (risques, niveaux, pipeline) et plan de la v1.0.0
│   ├── adr/                    # Décisions d'architecture
│   ├── api/                    # Descriptions OpenAPI des services (générées, jamais servies)
│   ├── experiments/            # Protocoles d'expérimentation
│   ├── security/               # Scans OWASP ZAP : méthode, rapports, plan de remédiation
│   └── tests/                  # Tests de propriétés, de mutation, de contrat et de résilience : méthode, résultats
├── docker-compose.yml          # Infrastructure de développement
└── .env.example                # Variables d'environnement de développement
```

Chaque service expose `GET /health`, qui renvoie `{ status, service, timestamp }`.

## Prérequis

- Node.js 22 ou plus récent (24 recommandé)
- pnpm 12 (`corepack enable` utilise automatiquement la version déclarée dans `package.json`)
- Docker avec le plugin Compose v2

## Démarrage

```bash
cp .env.example .env
pnpm install
pnpm infra:up
pnpm dev
```

`pnpm infra:up` attend que PostgreSQL, RabbitMQ, Keycloak, Mailpit et la gateway soient déclarés sains. Le premier démarrage de Keycloak peut prendre une minute.

### Application web

L'application web (Next.js, en français) est un client OIDC public de Keycloak (Authorization Code avec PKCE S256). Ses jetons restent côté serveur, chiffrés dans des cookies httpOnly ; elle appelle les API par la gateway locale avec le jeton de l'utilisateur ([ADR 0015](docs/adr/0015-session-web-et-role-vendeur.md)). En développement, `next dev` lit le `.env` de la racine.

- **Inscription** : bouton « Créer un compte » (formulaire Keycloak) ; tout nouveau compte reçoit le rôle `acheteur` (US-01).
- **Devenir vendeur** : espace vendeur, acceptation de la charte ; catalog-service attribue le rôle `vendeur` dans Keycloak (US-02).
- Comptes de test du realm : `acheteur`, `vendeur`, `admin` (mot de passe identique à l'identifiant).

Le realm n'est importé que s'il n'existe pas encore. Après une mise à jour de `infra/keycloak/realm-collector.json` (ce lot : inscription, rôle par défaut, client de service `catalog-service`), il faut le réimporter : `docker compose down -v` puis `pnpm infra:up` efface **toutes** les données locales (comptes, boutiques, articles), ou bien supprimer seulement le realm `collector` dans la console d'administration puis redémarrer Keycloak (`docker compose restart keycloak`) ; les comptes recréés ont alors de nouveaux identifiants.

Tests de bout en bout (Playwright, Chrome) : `apps/web/e2e/stack.sh up`, `pnpm build`, `pnpm --filter @collector/web test:e2e`, puis `apps/web/e2e/stack.sh down`. La pile e2e est un projet docker compose distinct (`collector-e2e`, autres ports) : elle ne touche pas aux données de développement.

## Ports

| Composant            | Adresse locale               | Identifiants de développement |
| -------------------- | ---------------------------- | ----------------------------- |
| Application web      | http://localhost:3000        |                               |
| catalog-service      | http://localhost:3001/health |                               |
| moderation-service   | http://localhost:3002/health |                               |
| notification-service | http://localhost:3003/health |                               |
| PostgreSQL           | 127.0.0.1:5433               | `collector` / `collector`     |
| RabbitMQ (AMQP)      | 127.0.0.1:5673               | `collector` / `collector`     |
| RabbitMQ (console)   | http://localhost:15673       | `collector` / `collector`     |
| Keycloak             | http://localhost:8180        | `admin` / `admin`             |
| Gateway (Envoy)      | http://localhost:8088/api    |                               |
| Mailpit (SMTP)       | 127.0.0.1:1026               |                               |
| Mailpit (interface)  | http://localhost:8026        |                               |

Les ports de l'infrastructure sont volontairement décalés par rapport aux valeurs par défaut pour éviter les conflits avec d'autres projets. Ils sont tous liés à `127.0.0.1`.

Dans PostgreSQL, chaque service possède son schéma et son utilisateur (`catalog_user`, `moderation_user`, `notification_user`) ; Keycloak utilise sa propre base `keycloak`. Les mots de passe sont dans `.env.example`.

## Commandes utiles

| Commande                                  | Effet                                                                                          |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `pnpm dev`                                | Lance les services et l'application web en mode watch                                          |
| `pnpm build`                              | Construit tous les paquets                                                                     |
| `pnpm test`                               | Lance tous les tests (unitaires et intégration)                                                |
| `pnpm test:cov`                           | Lance tous les tests avec couverture (rapports lcov dans `*/coverage/`)                        |
| `pnpm test:contract`                      | Tests de contrat des événements ([`docs/tests/contrats.md`](docs/tests/contrats.md))           |
| `pnpm test:resilience`                    | Tests de résilience, pannes injectées ([`docs/tests/resilience.md`](docs/tests/resilience.md)) |
| `pnpm test:mutation`                      | Tests de mutation du code critique ([`docs/tests/mutation.md`](docs/tests/mutation.md))        |
| `pnpm --filter <paquet> test:unit`        | Tests unitaires d'un service                                                                   |
| `pnpm --filter <paquet> test:integration` | Tests d'intégration (supertest) d'un service                                                   |
| `pnpm --filter @collector/web test:e2e`   | Parcours de bout en bout de l'application web (voir ci-dessus)                                 |
| `pnpm lint`                               | Analyse ESLint de tout le dépôt                                                                |
| `pnpm format`                             | Formate le code avec Prettier                                                                  |
| `pnpm typecheck`                          | Vérifie les types de tous les paquets                                                          |
| `pnpm infra:down`                         | Arrête l'infrastructure (`docker compose down -v` pour effacer les données)                    |

## Événements

Les services communiquent via l'exchange topic `collector.events`. La clé de routage est le type d'événement : `article.submitted`, `article.approved`, `article.rejected`, `article.review_required`, `article.published`, `article.price_changed`, `fraud.alert`. L'enveloppe commune et les types de payload sont définis dans `packages/contracts`.

Principaux payloads :

| Événement                 | Contenu                                                                                     |
| ------------------------- | ------------------------------------------------------------------------------------------- |
| `article.submitted`       | `articleId`, `sellerId`, `title`, `description`, `categoryId`, `photoUrls` (liste), `price` |
| `article.approved`        | `articleId`, `moderatorId`                                                                  |
| `article.rejected`        | `articleId`, `moderatorId`, `reasons` (liste d'au moins un motif)                           |
| `article.review_required` | `articleId`, `reasons` (liste d'au moins une raison)                                        |
| `article.published`       | `articleId`, `sellerId`, `title`, `categoryId`, `price`, `publishedAt`                      |
| `article.price_changed`   | `articleId`, `sellerId`, `title`, `previousPrice`, `newPrice`                               |
| `fraud.alert`             | `sellerId`, `articleId` (facultatif), `severity`, `reason`                                  |

Les motifs connus sont dans `RejectionReasons` et `FraudReasons` ; un consommateur doit accepter un motif qu'il ne connaît pas.

Le paquet `@collector/messaging` (`packages/messaging`, [ADR 0013](docs/adr/0013-paquet-messagerie-partage.md)) fournit aux services NestJS ce qui leur est commun :

- `MessagingModule` : connexion RabbitMQ rouverte automatiquement et publication confirmée ;
- `OutboxModule`, `enqueueEvent` et `OutboxEvent` : outbox transactionnelle et son relais (chaque service crée la table `outbox_events` dans son schéma par une migration) ;
- `QueueConsumer` : classe de base d'un consommateur (file quorum, essais, lettres mortes) ;
- `parseEnvelope` et `UnprocessableMessageError` : validation des messages reçus.

Le paquet `@collector/auth` (`packages/auth`, [ADR 0014](docs/adr/0014-identite-partagee-et-notifications.md)) leur fournit l'identité transmise par la gateway et le contrôle des rôles (`@Roles`).

Le paquet `@collector/database` (`packages/database`) limite leur attente de PostgreSQL : si la base est lente ou muette, l'API répond 503 en moins de 5 secondes et `GET /health/ready` échoue ([`docs/tests/resilience.md`](docs/tests/resilience.md)).

Le paquet `@collector/metrics` (`packages/metrics`) mesure leurs requêtes HTTP (durée, route, code de réponse) pour Prometheus, sur le port `METRICS_PORT` posé par le chart Helm ; sans cette variable, en développement local, il n'ouvre rien ([`docs/observabilite.md`](docs/observabilite.md)).

Après une modification d'un paquet de `packages/`, relancer leur compilation : `pnpm --filter "./packages/*" build`.

catalog-service publie ses événements par une outbox transactionnelle ([ADR 0012](docs/adr/0012-outbox-publication-evenements.md)) : `article.submitted` à la soumission, `article.published` à l'approbation, `article.price_changed` au changement de prix. Il consomme les résultats de modération (`article.approved`, `article.rejected`, `article.review_required`) depuis la file quorum durable `catalog.moderation-results`. moderation-service consomme `article.submitted` depuis `moderation.articles` et `article.price_changed` depuis `moderation.price-changes`. notification-service consomme `article.published` depuis `notification.published-articles` et `article.price_changed` depuis `notification.price-changes`. Dans tous les cas, l'acquittement est manuel :

- un message impossible à traiter (invalide, ou pour le catalogue visant un article inconnu ou contraire à une décision déjà appliquée) part aussitôt dans la file de lettres mortes, `<file>.dlq` ;
- un échec passager est retenté 5 fois, une seconde d'écart par défaut (`CONSUMER_RETRY_DELAY_MS`), avant la file de lettres mortes ;
- un message en double est acquitté sans effet.

Les files de moderation-service et de notification-service sont aussi déclarées par catalog-service avant son premier envoi (`PREDECLARED_QUEUES` dans `packages/contracts`) : un article soumis avant le premier démarrage de moderation-service y attend son contrôle.

### Modération automatique (US-07, US-08)

| Contrôle                                                    | Résultat si non respecté                                    |
| ----------------------------------------------------------- | ----------------------------------------------------------- |
| Description d'au moins 50 caractères                        | `article.rejected`, motif `DESCRIPTION_TROP_COURTE`         |
| Au moins une photo                                          | `article.rejected`, motif `PHOTO_MANQUANTE`                 |
| Prix strictement positif                                    | `article.rejected`, motif `PRIX_INVALIDE`                   |
| Ni email ni téléphone français (titre, description)         | `article.rejected`, motif `COORDONNEES_PERSONNELLES`        |
| Prix inférieur à 3 fois la médiane des prix de la catégorie | `article.review_required` et `fraud.alert` (`PRIX_ANORMAL`) |

Un rejet porte tous ses motifs et l'emporte sur la mise en revue. La médiane est calculée sur les prix des articles approuvés ; le contrôle du prix ne s'applique qu'à partir de 5 articles approuvés dans la catégorie (`MODERATION_MIN_APPROVED_ARTICLES`).

### Soumission répétée (COL-35)

`POST /articles` accepte un en-tête facultatif `Idempotency-Key` (16 à 64 lettres, chiffres, tirets ou tirets bas), unique par vendeur. Une soumission répétée avec la même clé reçoit l'article déjà créé, sans en créer un second. L'application web en génère une par formulaire.

### Changement de prix et fraude (US-09)

Le vendeur propriétaire change le prix d'un article publié avec `PATCH /articles/:id/price` (`{ "priceCents": 9500 }`). Réponses : 403 pour un autre vendeur, 404 si l'article n'existe pas, 409 s'il n'est pas publié. Chaque prix est conservé avec sa date dans `catalog.price_history`.

moderation-service enregistre chaque changement et émet `fraud.alert` (motif `VARIATION_PRIX_ANORMALE`) si l'écart dépasse 50 % de l'ancien prix, à la hausse ou à la baisse (`MODERATION_MAX_PRICE_VARIATION_PERCENT`). L'article reste publié. Le backlog ne fixe pas ce seuil : 50 % est une valeur provisoire, à valider avec la direction. Chaque changement est comparé au prix précédent : une suite de petites variations ne déclenche pas d'alerte.

### Préférences et centres d'intérêt (US-10)

API de notification-service, réservée au rôle `acheteur` (que les vendeurs ont aussi) :

| Requête                                                | Effet                                                                                   |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| `GET /interests`                                       | Catégories suivies                                                                      |
| `PUT /interests/:categoryId`, `DELETE` pour la retirer | S'abonne à une catégorie                                                                |
| `GET /preferences`                                     | Canaux choisis                                                                          |
| `PATCH /preferences`                                   | Modifie seulement les canaux fournis, par exemple `{ "newArticle": { "email": true } }` |

Il y a deux types de notification, `newArticle` et `priceChange`, et deux canaux, `inApp` (activé par défaut) et `email` (désactivé par défaut).

### Notifications (US-11, US-12)

Quand un article est publié, notification-service prévient les acheteurs abonnés à sa catégorie, sauf son vendeur, sur les canaux qu'ils ont choisis. Quand un prix change, il prévient de même ceux qui suivent l'article, à la baisse (« Prix en baisse : 120 € → 95 € ») comme à la hausse. Les notifications et les emails à envoyer sont enregistrés dans une même transaction que l'identifiant de l'événement : un message reçu deux fois ne notifie qu'une fois.

| Requête                                                    | Effet                                                                                |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `GET /followed-articles`                                   | Articles suivis                                                                      |
| `PUT /followed-articles/:articleId`, `DELETE` pour arrêter | Suit le prix d'un article                                                            |
| `GET /notifications`                                       | Notifications de l'acheteur connecté (`?unread=true`, `page`, `limit` de 50 au plus) |
| `PATCH /notifications/:id/read`                            | Marque une notification comme lue ; 404 si elle est à un autre acheteur              |

Les emails partent ensuite par SMTP (`SMTP_HOST`, `SMTP_PORT` ; Mailpit en développement, http://localhost:8026). Une panne du serveur SMTP ne bloque pas les notifications : l'envoi est réessayé avec un délai croissant, 20 fois au plus (environ 3 heures). Un email refusé définitivement ou abandonné reste en base au statut `ECHEC`. Si le service s'arrête juste après un envoi, l'email peut partir une seconde fois, avec le même `Message-ID`.

## Flux Git

Le dépôt suit un flux à trois niveaux : `feature -> develop -> main`.

| Branche           | Rôle                                                                           |
| ----------------- | ------------------------------------------------------------------------------ |
| `main`            | Code stable, livré et démontrable. Ne reçoit que des fusions depuis `develop`. |
| `develop`         | Branche d'intégration et branche par défaut du dépôt.                          |
| `feat/COL-xx-...` | Travail sur un ticket Jira, créé à partir de `develop`.                        |

1. Créer la branche depuis `develop` à jour : `git switch develop && git pull && git switch -c feat/COL-xx-description`.
2. Commiter en Conventional Commits avec la clé Jira, puis pousser la branche.
3. Ouvrir une pull request vers `develop` ; elle est fusionnée une fois la revue faite et les vérifications vertes.
4. Lorsque `develop` est stable, ouvrir une pull request de `develop` vers `main` pour livrer.

Aucun commit direct sur `develop` ni sur `main`.

## Conventions

- **Branches** : `feat/COL-xx-description-courte`, `fix/COL-xx-...`, `chore/COL-xx-...`, où `COL-xx` est la clé du ticket Jira.
- **Commits** : [Conventional Commits](https://www.conventionalcommits.org/fr/) avec la clé Jira en portée, par exemple `feat(COL-21): initialise le monorepo`.
- **Pull requests** : une PR par ticket, vers `develop`, tests et lint verts avant fusion.
- **Décisions d'architecture** : toute décision structurante fait l'objet d'un ADR dans [`docs/adr`](docs/adr/README.md).
- **Intégration continue** : chaque pull request et chaque push vers `develop` ou `main` passent par le pipeline décrit dans [`docs/ci.md`](docs/ci.md) (qualité, tests et couverture, contrats, SonarCloud, sécurité, build).
- **Tests** : risques, niveaux, outils, traçabilité et plan de test de la v1.0.0 dans [`docs/strategie-de-test.md`](docs/strategie-de-test.md).
- **Déploiement** : chaque push vers `develop` ou `main` publie les images sur GHCR ; le chart Helm, le labo k3d et le test de charge sont décrits dans [`docs/deploiement.md`](docs/deploiement.md), les environnements staging et production sur EKS (AWS Academy), déployés par Argo CD, dans [`docs/deploiement-aws.md`](docs/deploiement-aws.md), leur supervision et le test de charge dans le cluster dans [`docs/observabilite.md`](docs/observabilite.md).
- **Sécurité applicative** : scans OWASP ZAP du staging (application et API authentifiées), corrections, justifications et plan de remédiation dans [`docs/security/zap.md`](docs/security/zap.md) ; un scan baseline bloque la CI sur les alertes High.
- **Style** : ESLint et Prettier communs, configuration dans `eslint.config.mjs` et `.prettierrc.json`.
