# Déploiement

Trois éléments, du code au cluster :

1. **Images** : le workflow [`.github/workflows/images.yml`](../.github/workflows/images.yml) construit, analyse et publie sur GHCR les images des quatre applications à chaque push sur `develop` ou `main`.
2. **Chart Helm** : [`infra/helm/collector`](../infra/helm/collector) décrit le déploiement des quatre applications sur Kubernetes, derrière Envoy Gateway, avec un fichier values par environnement.
3. **Test de charge** : [`tests/load/catalogue.js`](../tests/load/catalogue.js) (k6) vérifie les temps de réponse du catalogue public et le passage à l'échelle automatique (HPA).

PostgreSQL, RabbitMQ et Keycloak restent pour l'instant ceux du labo k3d : PostgreSQL et Keycloak de docker compose, RabbitMQ du Cluster Operator ([COL-30](experiments/col-30-rabbitmq-kubernetes.md)).

## Publication des images (COL-24)

```mermaid
flowchart LR
  evt(["push<br/>develop, main"]) --> m{{"matrice<br/>catalog, moderation,<br/>notification, web"}}
  m --> b["docker build<br/>(cache GitHub Actions)"] --> t{"Trivy image<br/>CRITICAL ?"}
  t -- "aucune" --> p["docker push<br/>ghcr.io/joosxphh/collector-shop/&lt;app&gt;"]
  t -- "au moins une" --> x(["échec, rien n'est publié"])
```

| Élément     | Choix                                                                                                                                                                                                                                                                                                                                                                                            |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Déclencheur | chaque push sur `develop` ou `main` (donc chaque fusion), ou lancement manuel (`workflow_dispatch`)                                                                                                                                                                                                                                                                                              |
| Images      | `ghcr.io/joosxphh/collector-shop/catalog-service`, `…/moderation-service`, `…/notification-service`, `…/web`                                                                                                                                                                                                                                                                                     |
| Étiquettes  | `sha-<SHA court>` (immuable : c'est elle que staging et production déploient) et `<branche>` (`develop`, `main` : suit le dernier commit publié)                                                                                                                                                                                                                                                 |
| Analyse     | Trivy v0.77.0 sur l'image construite, **avant** publication ; échec sur toute vulnérabilité `CRITICAL` : une image vulnérable n'atteint jamais le registre                                                                                                                                                                                                                                       |
| Permissions | `permissions: {}` au niveau du workflow ; le job a `contents: read` et `packages: write`, son seul droit d'écriture ; `GITHUB_TOKEN` suffit, aucun secret à créer                                                                                                                                                                                                                                |
| Actions     | figées par SHA de commit, version en commentaire, comme dans `ci.yml` (`docker/metadata-action`, `setup-buildx-action`, `build-push-action`, `login-action`, `aquasecurity/trivy-action`, `actions/checkout`)                                                                                                                                                                                    |
| Publication | `docker push --all-tags`, réessayé jusqu'à 4 fois après un délai croissant (20, 40, 60 s, plus un décalage aléatoire d'un job à l'autre) : les quatre images, publiées en parallèle, partagent les couches de l'image de base Node, et GHCR répond alors parfois `unknown blob`. Le push est idempotent (couches déjà envoyées ignorées) ; la construction et l'analyse Trivy restent parallèles |
| Concurrence | deux pushes rapprochés sur une branche s'exécutent l'un après l'autre (`cancel-in-progress: false`) : l'étiquette de branche désigne toujours le dernier commit                                                                                                                                                                                                                                  |
| Libellés    | libellés OCI de `docker/metadata-action`, dont `org.opencontainers.image.source`, qui rattache chaque paquet au dépôt                                                                                                                                                                                                                                                                            |

Les quatre images sont construites en parallèle (matrice, `fail-fast: false` : une image en échec n'empêche pas la publication des autres). Le résumé de chaque exécution liste les étiquettes publiées.

### Rendre les images publiques (à faire une fois, dans GitHub)

Le cluster doit tirer les images sans secret. Sur GHCR, un paquet créé par un workflow est **privé** par défaut, même quand le dépôt est public. Après la première exécution du workflow sur `develop`, il faut donc, pour **chacun des quatre paquets** :

1. Ouvrir le profil GitHub, onglet **Packages** (`https://github.com/Joosxphh?tab=packages`), puis le paquet `collector-shop/catalog-service`.
2. **Package settings**, en bas à droite de la page du paquet.
3. **Danger Zone**, **Change visibility**, choisir **Public**, puis confirmer en saisissant le nom du paquet.
4. Dans la même page, section **Manage Actions access** : vérifier que le dépôt `collector-shop` y figure avec le rôle **Write** (c'est normalement le cas, le paquet ayant été créé par son workflow). Sinon, **Add Repository**, `collector-shop`, rôle **Write** : sans ce droit, les publications suivantes échouent (`403 Forbidden`).
5. Recommencer pour `collector-shop/moderation-service`, `collector-shop/notification-service` et `collector-shop/web`.

Contrôle, sans être connecté :

```bash
docker logout ghcr.io
docker pull ghcr.io/joosxphh/collector-shop/catalog-service:develop
```

Un paquet public ne peut plus redevenir privé. Les images ne contiennent aucun secret (configuration lue au démarrage, voir les Dockerfile), et le code est déjà public.

## Chart Helm

```text
infra/helm/
├── deploy-lab.sh                 # Déploiement dans le labo k3d (voir plus bas)
└── collector/
    ├── Chart.yaml
    ├── values.yaml               # Valeurs communes, commentées
    ├── values-lab.yaml           # Labo k3d : images locales, base collector_lab
    ├── values-staging.yaml       # Staging : images GHCR, étiquette sha-… imposée
    ├── values-production.yaml    # Production : idem, plus de ressources, 2 proxys Envoy
    └── templates/
        ├── deployment.yaml  service.yaml  hpa.yaml  pdb.yaml  networkpolicy.yaml
        ├── httproute.yaml   securitypolicy.yaml     gateway.yaml
        └── _helpers.tpl     NOTES.txt
```

### Ressources par service

Chaque service de `services:` (`catalog-service`, `moderation-service`, `notification-service`, `web`) produit, sous son propre nom :

| Ressource                 | Contenu                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Deployment`              | image `<registry>/<service>:<tag>` ; variables en clair (`env`) et lues dans des Secrets (`secretEnv`, jamais versionnés) ; mise à jour progressive sans perte de capacité (`maxUnavailable: 0`) ; conteneur non root, système de fichiers en lecture seule (sauf `/tmp` et `writablePaths`), aucune capacité Linux, profil seccomp, pas de jeton de l'API Kubernetes |
| Sondes                    | `startupProbe` (jusqu'à 2 minutes, le temps des migrations), `livenessProbe` (redémarrage après 3 échecs) et `readinessProbe` (retrait du Service après 3 échecs), toutes sur `GET /health` ; `GET /robots.txt` pour `web`, qui ne dépend ainsi ni de Keycloak ni des API                                                                                             |
| Ressources                | requêtes 100m CPU / 128 Mi (web : 192 Mi), limites 500m CPU / 256 Mi (web : 384 Mi) ; production : 200m / 256 Mi et 1 CPU / 512 Mi                                                                                                                                                                                                                                    |
| `Service`                 | ClusterIP, port 80 vers le port `http` du conteneur                                                                                                                                                                                                                                                                                                                   |
| `HorizontalPodAutoscaler` | 2 à 5 pods, cible 70 % de CPU, rapportés à `requests.cpu` (d'où l'importance de la fixer) ; labo : réduction après 1 minute sous la cible au lieu de 5                                                                                                                                                                                                                |
| `PodDisruptionBudget`     | `minAvailable: 1` : un drainage de nœud ou une mise à jour du cluster laisse toujours un pod prêt                                                                                                                                                                                                                                                                     |
| `NetworkPolicy`           | `exposure: gateway` : seuls les proxys Envoy (`envoy-gateway-system`) joignent le service, les en-têtes d'identité ne pouvant venir que d'eux ; `exposure: none` (moderation-service) : aucun appel entrant                                                                                                                                                           |
| En-têtes de réponse       | sur toutes les routes, par la gateway (`gateway.responseHeaders`) : `X-Content-Type-Options: nosniff`, `Cross-Origin-Resource-Policy: same-origin`, HSTS dès que le listener HTTPS est actif ; `Server` et `X-Powered-By` retirés ([`security/zap.md`](security/zap.md))                                                                                              |
| `HTTPRoute`               | `<service>-public` : routes sans authentification, en-têtes `x-user-*` du client retirés ; `<service>` : le reste du préfixe, JWT exigé                                                                                                                                                                                                                               |
| `SecurityPolicy`          | sur la route protégée : JWT Keycloak (émetteur, audience `collector-api`, clés JWKS), claims recopiés dans `x-user-id`, `x-user-roles` (et `x-user-email` pour notification-service)                                                                                                                                                                                  |

Routes exposées par la Gateway `collector-gateway` :

| Chemin                                                                 | Service              | Authentification                |
| ---------------------------------------------------------------------- | -------------------- | ------------------------------- |
| `/api/catalog/health`, `GET /api/catalog/categories`, `GET …/articles` | catalog-service      | aucune                          |
| `/api/catalog/…` (tout le reste)                                       | catalog-service      | JWT                             |
| `/api/notification/health`                                             | notification-service | aucune                          |
| `/api/notification/…`                                                  | notification-service | JWT                             |
| `/` (tout le reste)                                                    | web                  | session de l'application (OIDC) |

Le chart crée aussi la `Gateway` et son `EnvoyProxy` (`gateway.create`). L'`EnvoyProxy` donne au Service du proxy un nom fixe (`gateway.serviceName`) : `web` appelle les API par lui depuis le cluster, comme le navigateur. Le chart calcule cette adresse (`GATEWAY_URL`, `http://<gateway.serviceName>.<gateway.proxyNamespace>.svc.cluster.local`) : en HTTP, car le trafic ne quitte pas le cluster et le TLS des clients externes est terminé par le listener HTTPS de la Gateway. C'est la seule URL en clair des valeurs par défaut, marquée `NOSONAR` avec cette justification. La `GatewayClass`, ressource de cluster, n'est créée que si `gateway.createClass: true` (dans le labo, `setup.sh` la crée).

### Fichiers values

Les cartes (`services`, `env`, `secretEnv`) fusionnent avec `values.yaml` ; une section de réglages définie pour un service (`resources`, `autoscaling`, `probes`, etc.) remplace celle de `defaults` en entier.

| Réglage              | Labo (`values-lab.yaml`)                                     | Staging                                   | Production                                |
| -------------------- | ------------------------------------------------------------ | ----------------------------------------- | ----------------------------------------- |
| Images               | `collector/<service>:dev`, importées (`Never`)               | `ghcr.io/joosxphh/collector-shop/…`       | `ghcr.io/joosxphh/collector-shop/…`       |
| Étiquette            | `dev`                                                        | `sha-<court>` imposée (`--set image.tag`) | `sha-<court>` imposée (`--set image.tag`) |
| Proxys Envoy         | 1                                                            | 2                                         | 2                                         |
| Ressources           | communes                                                     | communes                                  | doublées                                  |
| Noms d'hôte          | tous (`localhost:8080`)                                      | `staging.collector-shop.example`          | `collector-shop.example`                  |
| Base catalog-service | Secret `catalog-service-lab` (base `collector_lab`)          | Secret `catalog-service`                  | Secret `catalog-service`                  |
| Keycloak             | HTTP, docker compose (`localhost:8180`, `host.k3d.internal`) | celui du labo, HTTP, provisoire           | celui du labo, HTTP, provisoire           |

Les adresses de Keycloak et de l'application ont des valeurs par défaut en HTTPS (`https://auth.collector-shop.example`, `https://collector-shop.example`) : un nouvel environnement n'hérite jamais d'une adresse en clair. Le labo, et pour l'instant staging et production, qui utilisent le Keycloak du labo, les remplacent explicitement par ses adresses HTTP dans leur fichier values, chacune commentée (`NOSONAR`, risque accepté et provisoire).

Avec `image.requireImmutableTag: true` (staging, production), le rendu échoue sur toute étiquette autre que `sha-<SHA court>` : une étiquette de branche désigne une image différente d'un jour à l'autre, et un retour arrière deviendrait impossible à tracer.

```bash
helm upgrade --install collector infra/helm/collector -n collector \
  -f infra/helm/collector/values-staging.yaml --set image.tag=sha-1a2b3c4
```

Les noms d'hôte de staging et de production sont des exemples, à remplacer par les vrais. Le listener HTTPS est prêt (`gateway.tls`) ; il sera activé avec les certificats.

Secrets attendus dans le namespace (créés hors du dépôt) : `catalog-service` (`CATALOG_DATABASE_URL`, `KEYCLOAK_CATALOG_CLIENT_SECRET`), `moderation-service` (`MODERATION_DATABASE_URL`), `notification-service` (`NOTIFICATION_DATABASE_URL`), `web` (`SESSION_SECRET`, 32 caractères au moins), et `collector-rabbitmq-default-user` (créé par le RabbitMQ Cluster Operator).

## Déploiement dans le labo k3d

Prérequis : labo créé (`infra/k8s/lab/setup.sh`), RabbitMQ installé (`infra/k8s/lab/rabbitmq/install.sh`), pile de développement démarrée (`pnpm infra:up`).

```bash
infra/helm/deploy-lab.sh              # SKIP_BUILD=1 pour ne pas reconstruire les images
```

Le script est idempotent :

1. il rétablit l'entrée DNS `host.k3d.internal` dans CoreDNS : k3s la perd à chaque redémarrage du poste, et les services ne joignent alors plus PostgreSQL, Keycloak ni Mailpit (`getaddrinfo EAI_AGAIN host.k3d.internal`) ;
2. il installe metrics-server (chart officiel 3.14.0, option `--kubelet-insecure-tls` pour k3d) s'il est absent. k3s le fournit par défaut ; le script ne fait alors que vérifier que l'API `v1beta1.metrics.k8s.io` est disponible ;
3. il crée la base `collector_lab` et ses schémas s'ils manquent, puis les Secrets à partir de `.env` (clé de session de `web` aléatoire, conservée d'un déploiement à l'autre) ;
4. il construit les quatre images, les importe dans le cluster et vide le cache de build. L'empreinte de chaque image est posée en annotation de ses pods : un pod n'est remplacé que si son image a changé ;
5. il supprime les ressources posées à la main par les labos COL-29 et COL-30 (`kubectl apply`), que Helm refuserait d'écraser (le sélecteur d'un Deployment est immuable). Les Secrets, RabbitMQ et les données sont conservés ;
6. il lance `helm upgrade --install` avec `values-lab.yaml`, nettoie les images remplacées, puis vérifie les routes (publiques : 200 ; protégée sans jeton : 401 ; page d'accueil : 200) et la lecture du CPU par chaque HPA.

Les scénarios existants (`infra/k8s/lab/test-auth.sh`, `rabbitmq/01-…06-*.sh`) visent les mêmes noms de Deployment et de Service et restent utilisables.

Contrôles manuels :

```bash
kubectl -n collector get deploy,hpa,pdb
kubectl -n collector top pods
kubectl -n collector describe hpa catalog-service   # événements SuccessfulRescale
```

`kubectl get hpa` doit afficher une utilisation (`cpu: 5%/70%`) et non `<unknown>/70%`, qui signale que metrics-server ne répond pas ou que le conteneur n'a pas de `requests.cpu`.

## Test de charge (k6)

[`tests/load/catalogue.js`](../tests/load/catalogue.js) simule des visiteurs anonymes du catalogue public (US-04). Chaque itération : liste des articles, liste filtrée par catégorie et fiche d'un article par l'API, puis page du catalogue et page d'un article de l'application web, avec une pause d'une seconde entre les deux groupes.

| Phase    | Durée | Utilisateurs virtuels |
| -------- | ----- | --------------------- |
| montée   | 30 s  | 0 → 20                |
| montée   | 1 min | 20 → 50               |
| montée   | 1 min | 50 → 100              |
| palier   | 2 min | 100                   |
| descente | 30 s  | 100 → 0               |

Seuils (le test échoue, code de sortie 99, si l'un n'est pas tenu) : `http_req_duration` p95 < 300 ms, `http_req_failed` < 1 %, `checks` > 99 %.

```bash
# BASE_URL : adresse de la gateway, http://localhost:8080 (labo) par défaut.
docker run --rm --network host -v "$PWD/tests/load:/scripts:ro" grafana/k6:2.4.0 \
  run /scripts/catalogue.js
# Dans un autre terminal, pour suivre le passage à l'échelle :
kubectl -n collector get hpa -w
```

Le script relève les articles publiés avant de commencer et s'arrête si le catalogue est vide (`test-auth.sh` publie un article).

### Résultat dans le labo (22 décembre 2026)

Labo k3d à un nœud, chart déployé par `deploy-lab.sh`, catalogue d'un article :

| Mesure        | Résultat                          | Seuil    |
| ------------- | --------------------------------- | -------- |
| Requêtes      | 48 402 en 5 min (161 par seconde) |          |
| Durée p95     | 71 ms (médiane 11 ms, max 947 ms) | < 300 ms |
| Erreurs HTTP  | 0,00 % (3 sur 48 402)             | < 1 %    |
| Vérifications | 99,99 %                           | > 99 %   |

Passage à l'échelle observé (`kubectl get hpa`, relevé toutes les 10 secondes) :

| Instant (début du test : 10:40) | catalog-service           | web                |
| ------------------------------- | ------------------------- | ------------------ |
| 10:40, ~20 utilisateurs         | 2 pods, 3 % → 43 % de CPU | 2 pods             |
| 10:41, ~50 utilisateurs         | 106 % → **4 pods**        | 193 % → **5 pods** |
| 10:42, ~70 utilisateurs         | **5 pods** (maximum)      | 5 pods             |
| 10:43-10:45, palier à 100       | 5 pods, 170-200 %         | 5 pods, 270-320 %  |
| après le test                   | retour à 2 pods           | retour à 2 pods    |

moderation-service et notification-service, absents du parcours, sont restés à 2 pods. Au palier de 100 utilisateurs, catalog-service et web sont au maximum de 5 pods et au-dessus de la cible (CPU rapporté à une requête de 100m ; la limite est à 500m) : les seuils de latence restent tenus, mais une charge plus forte demanderait un maximum plus élevé ou des requêtes CPU plus réalistes, ce que fait `values-production.yaml` (200m).

## Limites connues et suites

- **Connexion par l'application web du labo** : le client Keycloak `web` n'accepte comme adresse de retour que `WEB_URL` (`http://localhost:3000` par défaut, `docker-compose.yml`). Pour se connecter par `http://localhost:8080`, démarrer Keycloak avec `WEB_URL=http://localhost:8080`. Les pages publiques n'en dépendent pas.
- **Migrations** : chaque pod applique les migrations au démarrage. Au premier déploiement sur une base vide, deux pods peuvent les lancer en même temps ; la transaction du second échoue, le pod redémarre et trouve les migrations appliquées. Une tâche Helm `pre-upgrade` dédiée supprimerait ce redémarrage.
- **GitOps** : sur EKS, Argo CD déploie staging (`develop`) et production (`main`) ; l'étiquette `sha-…` est écrite dans `values-image.yaml` par une pull request ([ADR 0016](adr/0016-mise-a-jour-des-images-par-pull-request.md), [`deploiement-aws.md`](deploiement-aws.md)).
- **Dépendances** : sur EKS, PostgreSQL, RabbitMQ et Keycloak de staging et de production sont déployés par `infra/aws/up.sh` dans chaque namespace ([`deploiement-aws.md`](deploiement-aws.md)) ; hors EKS, `values-staging.yaml` et `values-production.yaml` pointent encore vers ceux du labo.
