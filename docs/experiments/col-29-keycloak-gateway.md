# Expérimentation COL-29 : Keycloak et Envoy Gateway

- Ticket : COL-29
- Branche : `feat/COL-29-keycloak-gateway`
- Date : 2026-12-17
- ADR concernées : [0005 Keycloak](../adr/0005-keycloak.md), [0007 Kubernetes](../adr/0007-kubernetes.md), [0010 Envoy Gateway](../adr/0010-envoy-gateway.md)
- Statut : terminée, décision d'adoption validée ; ADR 0005 et 0010 au statut « acceptée (COL-29) » (voir [Décision](#8-décision))

## 1. Hypothèse

Keycloak (émetteur des jetons) et Envoy Gateway (point d'entrée du cluster, Gateway API) peuvent se partager la sécurité des API de Collector.shop comme le prévoient les ADR 0005 et 0010 :

1. la gateway **authentifie** : elle rejette en 401, avant tout service, une requête sans jeton ou avec un jeton invalide (signature, émetteur, audience, expiration) ;
2. le service **autorise** : il reçoit l'identité et les rôles de l'utilisateur et renvoie 403 si le rôle requis manque ;
3. le tout avec une configuration standard (ressources Gateway API et Envoy Gateway, realm Keycloak versionné), reproductible en local, et un surcoût de latence négligeable (inférieur à quelques millisecondes par requête).

L'hypothèse est **validée** si un script automatique constate les codes 401 (gateway), 403 (service) et 201 (service) attendus, et si la latence ajoutée est mesurée et jugée acceptable.

## 2. Environnement

### Poste

| Élément    | Valeur                                         |
| ---------- | ---------------------------------------------- |
| OS         | Fedora Linux 44 (Workstation), noyau 7.3.8-200 |
| Processeur | 8 cœurs logiques                               |
| Mémoire    | 14 Go                                          |
| Docker     | 29.10.2 (pare-feu iptables + firewalld)        |

### Versions exactes

| Composant             | Version                                   | Vérification                                                            |
| --------------------- | ----------------------------------------- | ----------------------------------------------------------------------- |
| k3d                   | v5.9.0                                    | `k3d version`                                                           |
| k3s (Kubernetes)      | v1.35.5+k3s1                              | image par défaut de k3d v5.9.0, `kubectl get nodes`                     |
| containerd            | 2.2.3-k3s1                                | `kubectl get nodes -o wide`                                             |
| kubectl               | v1.35.11                                  | `kubectl version`                                                       |
| Helm                  | v4.2.2                                    | `helm version`                                                          |
| Envoy Gateway         | v1.10.1 (publiée le 2026-12-10)           | dernière stable : release GitHub « Latest » et `helm show chart`        |
| Envoy Proxy           | distroless-v1.40.2                        | image du Deployment créé par Envoy Gateway                              |
| Gateway API (CRD)     | v1.6.1, canal `standard`                  | annotation `gateway.networking.k8s.io/bundle-version` du CRD `gateways` |
| Keycloak              | 26.8.3 (`quay.io/keycloak/keycloak:26.8`) | `kc.sh --version`                                                       |
| PostgreSQL (Keycloak) | `postgres:17-alpine`                      | `docker-compose.yml`                                                    |
| Node.js               | 24 (`node:24-alpine` dans l'image)        | `apps/catalog-service/Dockerfile`                                       |
| pnpm                  | 12.15.0                                   | `packageManager` de `package.json`                                      |
| NestJS                | 11                                        | `apps/catalog-service/package.json`                                     |
| Relais TCP            | `alpine/socat:1.8.0.3`                    | `infra/k8s/lab/setup.sh`                                                |
| Pods de test          | `curlimages/curl:8.17.0`                  | scripts du labo                                                         |

D'après la matrice de compatibilité officielle (gateway.envoyproxy.io/news/releases/matrix), Envoy Gateway v1.10 va avec Gateway API v1.6.1, Envoy Proxy 1.40 et Kubernetes 1.34 à 1.37 : k3s 1.35 est dans la plage. La branche v1.10 est maintenue jusqu'au 2027-05-05.

### Ports (tous liés à `127.0.0.1` sur l'hôte)

| Port hôte | Destination                                    | Usage                           |
| --------- | ---------------------------------------------- | ------------------------------- |
| 8080      | load balancer k3d, port 80, Service Envoy      | HTTP via la gateway             |
| 8443      | load balancer k3d, port 443                    | réservé au futur listener HTTPS |
| 8180      | conteneur Keycloak, port 8080 (docker compose) | Keycloak (console, OIDC)        |
| aléatoire | API Kubernetes (port choisi par k3d)           | `kubectl`                       |

Le relais `collector-lab-keycloak-relay` écoute en plus sur `172.22.0.1:8180`, la passerelle du réseau Docker de k3d, uniquement joignable depuis le cluster (voir la difficulté 5 en section 6).

## 3. Schéma des interactions

### Composants

```mermaid
flowchart LR
  subgraph hote["Poste (hôte)"]
    client["Client<br/>navigateur ou curl"]
    subgraph compose["docker compose"]
      kc["Keycloak 26.8<br/>realm collector<br/>127.0.0.1:8180"]
      pg[("PostgreSQL<br/>base keycloak")]
    end
    relay["Relais socat<br/>172.22.0.1:8180"]
  end
  subgraph k3d["Cluster k3d collector-lab"]
    lb["Load balancer k3d<br/>127.0.0.1:8080"]
    subgraph egs["namespace envoy-gateway-system"]
      eg["Envoy Gateway<br/>(contrôleur)"]
      envoy["Proxy Envoy<br/>Gateway collector-gateway"]
    end
    subgraph col["namespace collector"]
      svc["catalog-service<br/>NestJS, RolesGuard"]
    end
  end
  client -- "1. jeton (OIDC)" --> kc
  kc --- pg
  client -- "2. requête + Bearer" --> lb --> envoy
  envoy -- "JWKS (mis en cache)<br/>host.k3d.internal:8180" --> relay --> kc
  envoy -- "3. requête + x-user-id, x-user-roles<br/>(NetworkPolicy : seul Envoy entre)" --> svc
  eg -. "configure (xDS)" .-> envoy
```

### Séquence d'une requête protégée

```mermaid
sequenceDiagram
  autonumber
  participant C as Client
  participant K as Keycloak (localhost:8180)
  participant E as Envoy (gateway)
  participant S as catalog-service
  C->>K: POST /realms/collector/.../token
  K-->>C: JWT (iss = http://localhost:8180/realms/collector, aud = collector-api, realm_access.roles)
  C->>E: POST /api/catalog/categories (Authorization: Bearer JWT)
  opt clés absentes du cache
    E->>K: GET /realms/collector/.../certs (via host.k3d.internal)
    K-->>E: JWKS
  end
  alt jeton absent ou invalide
    E-->>C: 401 (texte brut « Jwt ... », sans appel au service)
  else jeton valide
    E->>S: POST /categories (x-user-id = sub, x-user-roles = rôles en JSON base64)
    alt rôle admin absent
      S-->>C: 403 (JSON NestJS)
    else rôle admin présent
      S-->>C: 201 { id, name, createdBy }
    end
  end
```

### Partage des responsabilités

| Contrôle                                          | Où                     | Résultat en cas d'échec |
| ------------------------------------------------- | ---------------------- | ----------------------- |
| Présence et format du jeton                       | Envoy (SecurityPolicy) | 401                     |
| Signature (JWKS du realm), expiration             | Envoy                  | 401                     |
| Émetteur `http://localhost:8180/realms/collector` | Envoy                  | 401                     |
| Audience `collector-api`                          | Envoy                  | 401                     |
| Rôle requis (`@Roles('admin')`)                   | catalog-service        | 403                     |
| Provenance de la requête (seul Envoy)             | NetworkPolicy          | connexion refusée       |

## 4. Étapes reproductibles

### Prérequis

Docker, k3d v5, kubectl, Helm (3.8 ou plus pour les charts OCI ; testé en 4.2.2), curl, jq, Node.js 24 et pnpm (pour les tests du service). Ports 8080, 8443 et 8180 libres sur `127.0.0.1`.

### Commandes

```bash
pnpm install
pnpm infra:up                         # PostgreSQL, RabbitMQ, Keycloak (import du realm), Mailpit
infra/k8s/lab/setup.sh                # recrée tout le labo de zéro (environ 2 min 30)
infra/k8s/lab/test-auth.sh            # 9 vérifications 401 / 403 / 201
infra/k8s/lab/bench-latency.sh 100 3  # mesure de latence (3 séries de 100 requêtes)
pnpm --filter @collector/catalog-service test
```

Nettoyage : `k3d cluster delete collector-lab && docker rm -f collector-lab-keycloak-relay`.

### Ce que fait `setup.sh`

1. **Cluster** sans Traefik, ports publiés sur le load balancer :

   ```bash
   k3d cluster create collector-lab --servers 1 \
     --k3s-arg "--disable=traefik@server:0" \
     -p "127.0.0.1:8080:80@loadbalancer" -p "127.0.0.1:8443:443@loadbalancer" --wait
   ```

2. **Relais vers Keycloak** sur la passerelle du réseau k3d (adresse relue à chaque exécution) :

   ```bash
   K3D_GATEWAY_IP=$(docker network inspect k3d-collector-lab --format '{{(index .IPAM.Config 0).Gateway}}')
   docker run -d --name collector-lab-keycloak-relay --network host --restart unless-stopped \
     alpine/socat:1.8.0.3 "TCP-LISTEN:8180,bind=${K3D_GATEWAY_IP},fork,reuseaddr" "TCP:127.0.0.1:8180"
   ```

3. **Image de catalog-service**, construite depuis la racine du monorepo (build multi-étapes, `pnpm deploy --prod`, utilisateur `1000:1000`) puis importée sans registre :

   ```bash
   docker build -f apps/catalog-service/Dockerfile -t collector/catalog-service:dev .
   k3d image import collector/catalog-service:dev -c collector-lab
   ```

4. **CRD Gateway API (canal standard) et Envoy Gateway**, procédure officielle « Install with Helm » avec chart CRD séparé :

   ```bash
   helm pull oci://docker.io/envoyproxy/gateway-crds-helm --version v1.10.1 -d "$CHART_DIR"
   helm template eg-crds "$CHART_DIR"/gateway-crds-helm-*.tgz \
     --set crds.gatewayAPI.enabled=true --set crds.gatewayAPI.channel=standard \
     --set crds.envoyGateway.enabled=true \
     | kubectl apply --server-side -f -
   helm install eg oci://docker.io/envoyproxy/gateway-helm --version v1.10.1 \
     -n envoy-gateway-system --create-namespace --set crds.enabled=false --wait
   kubectl wait --timeout=5m -n envoy-gateway-system deployment/envoy-gateway --for=condition=Available
   ```

5. **Manifestes du labo** : `kubectl apply -k infra/k8s/lab`, puis attente du déploiement et de la condition `Programmed` de la Gateway.
6. **Vérifications** : découverte OIDC lue depuis un pod (émetteur attendu), puis `GET http://localhost:8080/api/catalog/health` en 200.

### Fichiers

| Fichier                                     | Contenu                                                                                                  |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `docker-compose.yml`                        | Keycloak : `start-dev --import-realm`, `KC_HOSTNAME`, `KC_HOSTNAME_BACKCHANNEL_DYNAMIC`, volume du realm |
| `infra/keycloak/realm-collector.json`       | realm, rôles, clients `web` et `collector-tests`, 3 utilisateurs de test                                 |
| `infra/keycloak/get-token.sh`               | jeton d'un utilisateur de test (tests uniquement), option `--decode`                                     |
| `infra/k8s/lab/gateway.yaml`                | `GatewayClass` `envoy-gateway`, `Gateway` `collector-gateway` (HTTP, port 80)                            |
| `infra/k8s/lab/httproute-catalog.yaml`      | route publique `Exact /api/catalog/health`, route protégée `PathPrefix /api/catalog`                     |
| `infra/k8s/lab/securitypolicy-catalog.yaml` | validation JWT et `claimToHeaders`                                                                       |
| `infra/k8s/lab/networkpolicy-catalog.yaml`  | seuls les proxys Envoy joignent catalog-service                                                          |
| `infra/k8s/lab/catalog-service.yaml`        | Deployment (sondes, non root, système de fichiers en lecture seule) et Service                           |
| `packages/auth/` (COL-18)                   | `@Roles`, `RolesGuard`, décodage des en-têtes de la gateway                                              |
| `apps/catalog-service/src/categories/`      | endpoint de test `POST /categories` réservé à admin                                                      |

### Configuration Keycloak

- **Rôles de realm** : `acheteur`, `vendeur`, `admin`.
- **Client `web`** : public, Authorization Code avec **PKCE S256 obligatoire**, grant `password` et flux implicite désactivés, redirections limitées à `http://localhost:3000/*`.
- **Client `collector-tests`** : **réservé aux tests**, seul le grant `password` est actif (déconseillé par OAuth 2.1 car le client manipule le mot de passe). À supprimer de tout realm non local ; son nom et sa description le rappellent.
- **Audience** : un mapper `oidc-audience-mapper` sur chaque client ajoute `collector-api` à `aud`.
- **Rôles dans le jeton** : claim `realm_access.roles`, produite par le scope par défaut `roles`.
- **Utilisateurs de test** (mot de passe = nom d'utilisateur, développement uniquement) : `acheteur` (acheteur), `vendeur` (acheteur, vendeur), `admin` (admin).

### Émetteur des jetons : solution retenue

Le navigateur joint Keycloak par `localhost:8180`, la gateway par `host.k3d.internal:8180`. Par défaut, Keycloak déduit son URL de chaque requête : le claim `iss` dépendrait du chemin d'obtention du jeton, et la gateway, qui compare `iss` à une valeur unique, en refuserait une partie.

```yaml
KC_HOSTNAME: http://localhost:${KEYCLOAK_PORT:-8180}
KC_HOSTNAME_BACKCHANNEL_DYNAMIC: 'true'
```

- `KC_HOSTNAME` fixe l'URL publique : `iss` vaut toujours `http://localhost:8180/realms/collector`, ainsi que les endpoints vus par le navigateur (page de connexion).
- `KC_HOSTNAME_BACKCHANNEL_DYNAMIC` : les endpoints appelés de serveur à serveur (`token_endpoint`, `jwks_uri`) suivent l'hôte de la requête ; lus depuis k3d, ils pointent vers `host.k3d.internal`.

La SecurityPolicy distingue donc l'**émetteur attendu** (`http://localhost:8180/realms/collector`, simple chaîne comparée, jamais appelée) et l'**URL du JWKS** (`http://host.k3d.internal:8180/.../certs`, appelée pour obtenir les clés). En production, `KC_HOSTNAME` vaudra l'URL HTTPS publique de Keycloak, avec le même mécanisme.

Alternatives écartées : un nom d'hôte commun (entrée `/etc/hosts` sur chaque poste, ou DNS externe de type `*.localtest.me`) ; plusieurs émetteurs acceptés par la gateway (vérification affaiblie) ; Keycloak dans le cluster (cible de production, hors périmètre de ce labo).

## 5. Résultats mesurés

### Jetons émis

Décodés avec `infra/keycloak/get-token.sh <utilisateur> --decode` (extraits) :

| Utilisateur | `iss`                                    | `aud`                      | `realm_access.roles` (rôles métier) |
| ----------- | ---------------------------------------- | -------------------------- | ----------------------------------- |
| `acheteur`  | `http://localhost:8180/realms/collector` | `collector-api`, `account` | `acheteur`                          |
| `vendeur`   | idem                                     | idem                       | `acheteur`, `vendeur`               |
| `admin`     | idem                                     | idem                       | `admin`                             |

Chaque jeton contient aussi les rôles par défaut de Keycloak (`default-roles-collector`, `offline_access`, `uma_authorization`). Durée de vie : 300 s, signature RS256. Un jeton obtenu **depuis un pod** par `host.k3d.internal` porte le même `iss`, et son `kid` figure dans le JWKS lu depuis le cluster.

Contrôles Keycloak : grant `password` refusé sur `web` (`unauthorized_client`) ; autorisation `web` sans `code_challenge` refusée (`Missing parameter: code_challenge_method`) ; mauvais mot de passe refusé (`400 invalid_grant`).

### Tests d'authentification et d'autorisation (`test-auth.sh`)

Le script vérifie le code **et l'origine** de chaque réponse : Envoy répond en texte brut (`text/plain`), catalog-service en JSON (`application/json`), erreurs comprises. À l'origine, le script s'appuyait sur l'en-tête `x-powered-by: Express`, retiré depuis le scan OWASP ZAP (COL-23).

| #   | Requête                                                     | Attendu | Obtenu                                 | Origine |
| --- | ----------------------------------------------------------- | ------- | -------------------------------------- | ------- |
| 1   | `GET /api/catalog/health` sans jeton                        | 200     | 200                                    | service |
| 2   | `POST /api/catalog/categories` sans jeton                   | 401     | 401 `Jwt is missing`                   | gateway |
| 3   | jeton mal formé                                             | 401     | 401 `Jwt is not in the form of ...`    | gateway |
| 4   | jeton admin à signature altérée                             | 401     | 401 `Jwt verification fails`           | gateway |
| 5   | jeton valide d'un autre émetteur (realm `master`)           | 401     | 401 `Jwt issuer is not configured`     | gateway |
| 6   | jeton vendeur                                               | 403     | 403                                    | service |
| 7   | jeton acheteur + en-têtes `x-user-roles`/`x-user-id` forgés | 403     | 403 (en-têtes écrasés par Envoy)       | service |
| 8   | jeton admin                                                 | 201     | 201, `createdBy` = `sub` de l'admin    | service |
| 9   | appel direct du Service depuis un autre namespace           | refusé  | connexion refusée (témoin Envoy : 201) | réseau  |

Résultat après recréation complète du labo : **9 réussis, 0 échec**. Le témoin du cas 9 (pod portant les labels des proxys Envoy) obtient 201 **avec des en-têtes forgés** : le service fait confiance aux en-têtes, la NetworkPolicy est donc indispensable.

Tests du service (`pnpm --filter @collector/catalog-service test`) : **33 tests, 5 suites, tous verts** (guard, décodage des en-têtes, intégration de `POST /categories` : 401, 403, 201, 400).

### Latence (`bench-latency.sh`)

**Protocole.** Même requête `POST /categories` (admin, 201), envoyée depuis un pod du cluster pour exclure le load balancer de k3d. Préchauffage de 20 requêtes, puis 3 séries de 100 requêtes séquentielles sur une connexion keep-alive ; durée `time_total` de curl.

- **A, direct** : pod vers Service `catalog-service` (en-têtes d'identité posés à la main) ;
- **B, gateway sans SecurityPolicy** : pod vers Envoy vers le service (politique retirée pendant la mesure) ;
- **C, gateway avec SecurityPolicy** : validation JWT et `claimToHeaders` (jeton admin).

**Résultats** (0 réponse non 201 sur 900) :

| Scénario            | Série 1 moy. / p95 | Série 2 moy. / p95 | Série 3 moy. / p95 | **Moyenne des séries : moy. / p95** |
| ------------------- | ------------------ | ------------------ | ------------------ | ----------------------------------- |
| A, direct           | 0,40 / 0,64 ms     | 0,63 / 1,17 ms     | 0,60 / 1,08 ms     | **0,54 / 0,96 ms**                  |
| B, gateway sans JWT | 0,80 / 1,16 ms     | 1,13 / 1,69 ms     | 1,07 / 1,50 ms     | **1,00 / 1,45 ms**                  |
| C, gateway avec JWT | 1,39 / 1,80 ms     | 1,28 / 1,96 ms     | 1,32 / 1,98 ms     | **1,33 / 1,91 ms**                  |

| Surcoût                                      | Moyenne      | p95          |
| -------------------------------------------- | ------------ | ------------ |
| Validation JWT (C moins B)                   | **+0,33 ms** | **+0,46 ms** |
| Passage par Envoy sans politique (B moins A) | +0,46 ms     | +0,49 ms     |
| Gateway complète avec JWT (C moins A)        | +0,79 ms     | +0,95 ms     |

Les écarts restent sous la milliseconde et sont du même ordre que la variation entre séries (environ 0,3 ms). La validation est locale : les clés du JWKS sont en cache, Keycloak n'est pas appelé à chaque requête.

## 6. Difficultés rencontrées et solutions

1. **Helm 4 et charts OCI.** La commande officielle `helm template oci://... | kubectl apply --server-side -f -` échoue (`apiVersion not set, kind not set`) : Helm 4 écrit `Pulled: ...` et `Digest: ...` sur stdout, ce qui crée un faux document YAML. La documentation vise Helm 3.
   **Solution :** `helm pull` dans un répertoire temporaire, puis `helm template` sur l'archive locale.
2. **Utilisateur non numérique.** Pod en `CreateContainerConfigError` : `runAsNonRoot` ne peut pas vérifier `USER node`.
   **Solution :** `USER 1000:1000` dans le Dockerfile.
3. **Émetteur variable.** Le claim `iss` dépend de l'hôte par lequel on joint Keycloak (`localhost` ou `host.k3d.internal`).
   **Solution :** `KC_HOSTNAME` (URL publique fixe) et `KC_HOSTNAME_BACKCHANNEL_DYNAMIC` (JWKS joignable depuis k3d), voir section 4.
4. **Import partiel du realm.** Déclarer `clientScopes` dans le fichier d'import remplace les scopes par défaut, dont `roles` : `realm_access` disparaîtrait du jeton.
   **Solution :** mapper d'audience placé sur les clients, aucun `clientScopes` dans le fichier.
5. **`host.k3d.internal` injoignable.** Il résout vers la passerelle du réseau k3d (`172.22.0.1`), alors que Keycloak n'est publié que sur `127.0.0.1:8180`.
   **Solution :** relais socat lié à la seule adresse de la passerelle k3d ; Keycloak reste invisible du réseau local. La publication sur `0.0.0.0` a été écartée, car elle exposerait la console (`admin`/`admin`).
6. **Import ignoré si le realm existe** (stratégie `IGNORE_EXISTING`, base persistante).
   **Solution :** documentée ; supprimer le realm ou lancer `docker compose down -v` pour réimporter.
7. **Format des claims tableau.** `claimToHeaders` transmet `realm_access.roles` en **JSON encodé en base64**, ce que la documentation ne précise pas. Constaté avec un serveur d'écho temporaire.
   **Solution :** décodage strict dans le service (base64, puis tableau de chaînes) ; test unitaire avec la valeur réelle relevée.
8. **Confiance dans les en-têtes.** Le service ne distingue pas un en-tête `x-user-*` posé par Envoy d'un en-tête forgé par un appelant interne.
   **Solution :** NetworkPolicy (seuls les proxys Envoy entrent) ; en-têtes retirés sur la route publique ; Envoy les écrase sur la route protégée.
9. **Route publique.** Une SecurityPolicy qui cible une HTTPRoute s'applique à toutes ses règles, alors que `/health` doit rester public.
   **Solution :** deux HTTPRoute ; `Exact /api/catalog/health` est prioritaire sur `PathPrefix /api/catalog`.
10. **Décorateur NestJS.** `Reflector.createDecorator` (NestJS 11) impose la forme `@Roles(['admin'])`.
    **Solution :** `SetMetadata` avec arguments variadiques, pour écrire `@Roles('admin')`.
11. **Faux positif du test de NetworkPolicy.** Juste après son démarrage, même un pod autorisé est refusé : kube-router enregistre l'IP du pod avec quelques secondes de retard.
    **Solution :** attente de 8 s et comparaison avec un pod témoin autorisé.
12. **Sortie perdue par `kubectl run -i`** si le conteneur se termine avant l'attachement : `setup.sh` annonçait à tort « Keycloak injoignable » sur un cluster neuf.
    **Solution :** attente de la fin du pod, puis lecture de `kubectl logs`.
13. **Première mesure de latence invalide.** Avec plusieurs URL, `curl -o /dev/null` ne vaut que pour la première ; 99 % de faux « non 201 ».
    **Solution :** un `-o /dev/null` par URL ; seuls les chiffres de la mesure corrigée sont retenus.

## 7. Limites

- **Keycloak hors du cluster.** Le labo réutilise le Keycloak de `docker-compose.yml` (`start-dev`, HTTP, base locale). Le relais socat et `host.k3d.internal` sont propres au poste de développement ; en production, Keycloak sera déployé dans le cluster ou exposé en HTTPS sous un nom public.
- **Pas de TLS.** Le listener HTTPS (port 8443) n'est pas encore configuré ; les mesures de latence n'incluent pas la terminaison TLS.
- **Mesures indicatives.** Un seul nœud, un poste de développement, requêtes séquentielles, pas de charge concurrente. Un test de charge (k6, plusieurs clients) reste nécessaire pour dimensionner les proxys.
- **Confiance réseau.** La NetworkPolicy repose sur des labels : quiconque peut créer un pod dans `envoy-gateway-system` avec ces labels contourne la gateway. Le mTLS entre Envoy et les services, ou une validation du JWT dans le service, renforcerait la défense en profondeur.
- **Audience non testée en négatif.** Aucun client du realm ne délivre de jeton sans `collector-api` par le grant `password` ; la vérification est configurée mais pas démontrée par un refus.
- **Expiration non testée en négatif.** Le test imposerait d'attendre 300 s ; la vérification est assurée par Envoy (comportement standard du filtre `jwt_authn`).
- **Périmètre.** Un seul service protégé, un seul endpoint de test sans persistance ; les en-têtes et le guard sont pour l'instant dans catalog-service.
- **Client de test.** `collector-tests` (grant `password`) et les mots de passe en clair du fichier de realm n'ont leur place qu'en local.

## 8. Décision

### Keycloak : adopté (ADR 0005 confirmée)

- Le realm complet (rôles, clients, audience, utilisateurs de test) tient dans un fichier JSON court, versionné, relu en revue et importé automatiquement.
- Les rôles arrivent dans le jeton sans développement (`realm_access.roles`), et le client `web` impose PKCE S256 par simple configuration.
- La seule difficulté de fond, l'émetteur variable selon l'hôte, se règle proprement avec l'option standard `KC_HOSTNAME`, qui sera de toute façon nécessaire en production.

Conditions : supprimer `collector-tests` et les utilisateurs de test hors local ; en production, Keycloak en mode `start` (pas `start-dev`), en HTTPS, avec `KC_HOSTNAME` sur l'URL publique.

### Envoy Gateway : adopté (ADR 0010 acceptée)

- L'hypothèse est vérifiée : les 9 cas du test automatique donnent le code et l'origine attendus, 401 à la gateway et 403 dans le service.
- La configuration ne comporte que des ressources standard de la Gateway API (`GatewayClass`, `Gateway`, `HTTPRoute`) et une `SecurityPolicy` de quelques lignes ; l'installation suit la procédure officielle en version stable v1.10.1, maintenue jusqu'en mai 2027.
- Le surcoût mesuré est négligeable : +0,33 ms en moyenne pour la validation JWT et +0,79 ms pour la gateway complète, bien en deçà du seuil de quelques millisecondes fixé par l'hypothèse.
- Les difficultés rencontrées relèvent de l'outillage (Helm 4) ou du réseau local (k3d) et ont toutes une solution documentée ; aucune ne remet en cause le choix.

Conditions et suites à prévoir :

1. décoder `x-user-roles` (JSON base64) dans un paquet partagé (`packages/`), utilisé par tous les services ;
2. garder une NetworkPolicy par service, puis étudier le mTLS entre Envoy et les services ;
3. ajouter le listener HTTPS (8443) et mesurer de nouveau la latence avec TLS ;
4. superviser Envoy Gateway (ADR 0009) et fixer le nom du Service des proxys via une ressource `EnvoyProxy`.

## 9. Évolutions du labo après COL-29

Les résultats des sections 5 à 8 sont ceux de l'expérimentation et restent valables. Le labo a ensuite évolué avec l'implémentation du catalog-service (COL-11 à COL-14) ; relancer les scripts donne donc des sorties différentes de celles reproduites plus haut.

- **Persistance.** Le service utilise le PostgreSQL de `docker-compose.yml` (schéma `catalog`, utilisateur `catalog_user`) et publie ses événements sur le RabbitMQ de `docker-compose.yml`. `setup.sh` crée un relais socat par service (`keycloak`, `postgres`, `rabbitmq`), sur le modèle de celui de Keycloak ; les URL de connexion sont dans le Secret `catalog-service`, créé par `setup.sh` à partir de `.env` (ou de `.env.example`) et jamais versionné (identifiants de développement).
- **Routes publiques.** En plus de `/api/catalog/health`, les lectures `GET /api/catalog/categories` et `GET /api/catalog/articles` passent sans jeton (route `catalog-service-public`, en-têtes `x-user-*` retirés). Toutes les autres requêtes restent soumises à la SecurityPolicy.
- **`test-auth.sh`.** Les catégories étant persistées et uniques, chaque exécution crée un nom distinct. Le script compte désormais 19 vérifications : les cas de COL-29, les lectures publiques et un parcours vendeur via la gateway (création de boutique, soumission d'article 403, 400 puis 201, article absent du catalogue public, réception de l'événement `article.submitted` dans une file temporaire de RabbitMQ).
- **`bench-latency.sh`.** Pour la même raison, la requête mesurée est un `PATCH` idempotent d'une catégorie dédiée (« Bench latence »), attendu en 200, au lieu du `POST` (201) de la mesure d'origine. Le chemin réseau et le contrôle JWT mesurés sont identiques ; l'écriture en base ajoute en revanche le même coût fixe aux deux configurations.
