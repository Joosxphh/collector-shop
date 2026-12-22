# Déploiement sur AWS (EKS, AWS Academy Learner Lab)

Environnements **staging** et **production** de Collector.shop sur Amazon EKS, dans le compte du Learner Lab d'AWS Academy (région `us-east-1`), déployés par **Argo CD** (GitOps, [ADR 0008](adr/0008-gitops-argocd-ghcr.md) et [ADR 0016](adr/0016-mise-a-jour-des-images-par-pull-request.md)). Ils complètent le [déploiement Helm](deploiement.md) : mêmes images GHCR, même chart, avec PostgreSQL, RabbitMQ et Keycloak déployés dans chaque namespace. La supervision (Prometheus, Grafana, alertes, test de charge dans le cluster) est décrite dans [`observabilite.md`](observabilite.md).

| Élément                   | Emplacement                                                                                           |
| ------------------------- | ----------------------------------------------------------------------------------------------------- |
| Infrastructure (VPC, EKS) | [`infra/terraform/aws`](../infra/terraform/aws)                                                       |
| Création et déploiement   | [`infra/aws/up.sh`](../infra/aws/up.sh)                                                               |
| Destruction et contrôle   | [`infra/aws/down.sh`](../infra/aws/down.sh)                                                           |
| Dépendances par namespace | [`infra/aws/k8s`](../infra/aws/k8s) (PostgreSQL, Keycloak, Mailpit, RabbitMQ, TLS)                    |
| Argo CD                   | [`infra/argocd`](../infra/argocd) (values du chart, projet, modèle d'Application)                     |
| Valeurs du chart          | `values-<env>.yaml`, [`infra/aws/values-eks.yaml`](../infra/aws/values-eks.yaml), `values-image.yaml` |
| Scans OWASP ZAP           | [`infra/aws/zap-scan.sh`](../infra/aws/zap-scan.sh), [`security/zap.md`](security/zap.md)             |
| Supervision               | [`infra/monitoring`](../infra/monitoring), [`observabilite.md`](observabilite.md)                     |

## Architecture

```mermaid
flowchart LR
  user(["navigateur, k6"]) -- "HTTPS 443" --> nlbs["NLB staging"] & nlbp["NLB production"]
  git[("GitHub<br/>develop, main")] -. "lu par" .-> argo

  subgraph vpc["VPC 10.40.0.0/16 : 2 zones, sous-réseaux publics, sans NAT"]
    nlbs & nlbp --> envoy

    subgraph eks["EKS 1.37 : node group managé, 4 t3.large"]
      subgraph egs["envoy-gateway-system"]
        envoy["Envoy : 2 proxys par Gateway<br/>TLS, JWT, routes"]
      end
      subgraph stg["staging (develop)"]
        apps_s["web, catalog-service,<br/>moderation-service, notification-service<br/>(HPA 2 à 5)"]
        deps_s[("Keycloak, PostgreSQL,<br/>RabbitMQ x3, Mailpit")]
      end
      subgraph prd["production (main)"]
        apps_p["mêmes applications<br/>(HPA 2 à 5)"]
        deps_p[("Keycloak, PostgreSQL,<br/>RabbitMQ x3, Mailpit")]
      end
      argo["Argo CD<br/>(port-forward)"]
      mon["Prometheus, Grafana,<br/>Alertmanager (port-forward)"]
      cm["cert-manager<br/>autorité auto-signée"]
    end
  end

  envoy --> apps_s & apps_p
  apps_s --> deps_s
  apps_p --> deps_p
  argo -- "synchronise" --> stg & prd
  mon -. "collecte" .-> envoy & apps_s & apps_p
  ghcr[("GHCR<br/>images publiques")] -. "pull sans secret" .-> eks
```

| Couche       | Choix                                                                                                                                                                                                                                                                                                                                                                   |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Réseau       | VPC sur `us-east-1a` et `us-east-1b`, un sous-réseau public `/20` par zone, Internet Gateway ; **pas de NAT Gateway** (0,045 $/h par passerelle, plus le trafic). Les nœuds ont une IPv4 publique ; leur groupe de sécurité, créé par EKS, ne laisse entrer que le trafic du cluster et celui du répartiteur                                                            |
| Cluster      | EKS 1.37 (version la plus récente en support standard), API privée et API publique **limitée à l'adresse IPv4 du poste de l'opérateur** (relevée par `infra/aws/lib.sh` à chaque exécution, `ADMIN_CIDRS` pour une autre liste ; `0.0.0.0/0` est refusé par une validation Terraform), authentification par entrées d'accès EKS (la session du lab est administratrice) |
| Nœuds        | node group managé, Amazon Linux 2023, `t3.large` (2 vCPU, 8 Gio), 4 nœuds (le maximum ; 3 ne suffisent pas aux deux environnements, voir [Résultats](#résultats-de-col-26-et-col-27)), disque gp3 chiffré de 40 Gio, IMDSv2 obligatoire                                                                                                                                 |
| Addons EKS   | `vpc-cni` (avec l'agent NetworkPolicy, sans lequel les NetworkPolicy du chart seraient ignorées), `kube-proxy`, `coredns` ; **pas de pilote EBS CSI** (voir [Stockage](#stockage))                                                                                                                                                                                      |
| Entrée       | Envoy Gateway v1.10.1, une Gateway et un Network Load Balancer par environnement (contrôleur de service d'EKS, rôle du cluster), donc un nom d'hôte distinct ; TLS terminé par Envoy, certificat cert-manager par environnement                                                                                                                                         |
| Données      | PostgreSQL 17 (une instance, une base `collector` à un schéma par service, une base `keycloak`), RabbitMQ 4.4 à 3 nœuds (Cluster Operator, comme [COL-30](experiments/col-30-rabbitmq-kubernetes.md)), volumes local-path                                                                                                                                               |
| Identité     | Keycloak 26.8 sous `https://<hôte>/keycloak`, realm du dépôt importé au premier démarrage, base PostgreSQL                                                                                                                                                                                                                                                              |
| Applications | chart `collector` déployé par Argo CD 3.6.7 : Application `collector-staging` (namespace `staging`, branche `develop`) et `collector-production` (namespace `production`, branche `main`), synchronisation automatique, prune et self-heal ; images `ghcr.io/joosxphh/collector-shop/*:sha-<SHA court>` de `values-image.yaml`                                          |
| Étiquettes   | `Projet=collector-shop` sur toutes les ressources Terraform (`default_tags`), les instances, disques et interfaces des nœuds (modèle de lancement) et le répartiteur (annotation du Service)                                                                                                                                                                            |

### Rôles IAM du Learner Lab

Le Learner Lab interdit de créer des rôles IAM et des fournisseurs OIDC : pas d'IRSA. Terraform utilise les rôles fournis, trouvés par motif (`data "aws_iam_roles"`, `name_regex`), sans que leur nom complet ni l'ID du compte figurent dans le dépôt :

| Rôle (motif)            | Utilisé par          | Politiques constatées (`aws iam list-attached-role-policies`)                                    |
| ----------------------- | -------------------- | ------------------------------------------------------------------------------------------------ |
| `.*LabEksClusterRole.*` | plan de contrôle EKS | AmazonEKSClusterPolicy, ComputePolicy, BlockStoragePolicy, LoadBalancingPolicy, NetworkingPolicy |
| `.*LabEksNodeRole.*`    | nœuds                | AmazonEKSWorkerNodePolicy, AmazonEKS_CNI_Policy, AmazonEC2ContainerRegistryReadOnly              |

Une précondition Terraform vérifie qu'un seul rôle correspond à chaque motif.

### Stockage

Le pilote EBS CSI n'est **pas installé** : sans IRSA ni Pod Identity, il agit avec le rôle des nœuds, et `aws iam simulate-principal-policy` donne `implicitDeny` à `LabEksNodeRole` pour `ec2:CreateVolume`, `AttachVolume`, `DeleteVolume` et `CreateTags`. Pod Identity est aussi exclu : aucun rôle du lab ne fait confiance à `pods.eks.amazonaws.com`.

Alternative retenue : **local-path-provisioner** (v0.0.39), classe de stockage par défaut. Les volumes de PostgreSQL et RabbitMQ sont des répertoires du disque gp3 du nœud. Conséquences : un pod à volume reste sur son nœud, et ses données disparaissent si le nœud est remplacé. Acceptable pour un staging recréé à chaque session.

Autre possibilité, non retenue par défaut : prendre `LabRole` comme rôle des nœuds (`node_role_pattern = "^LabRole$"`) et `enable_ebs_csi = true`. `LabRole` fait confiance à EC2 et la simulation lui accorde les droits EBS ; le pilote les obtiendrait par les métadonnées de l'instance (d'où le saut IMDS à 2 dans le modèle de lancement). Ce rôle est beaucoup plus large que nécessaire pour des nœuds.

### TLS sans nom de domaine

Pas de domaine, donc pas d'autorité publique (Let's Encrypt exige un nom qu'on contrôle) :

1. cert-manager crée une autorité auto-signée (`ClusterIssuer` `collector-ca`) ;
2. elle signe, pour chaque environnement, le certificat du nom DNS de son NLB (`*.elb.us-east-1.amazonaws.com`), connu une fois le Service créé : `up.sh` déploie d'abord l'Application avec la Gateway seule, attend ce nom, puis émet le certificat (`collector-staging-tls`, `collector-production-tls`, [`tls-certificate.yaml`](../infra/aws/k8s/tls-certificate.yaml)) et active le listener HTTPS ;
3. le certificat de l'autorité est exporté dans `infra/aws/.generated/ca.crt` (ignoré par Git), à importer dans le navigateur, ou à passer à curl et k6.

Le listener HTTP (80) reste ouvert : `web` appelle les API par le Service interne du proxy, et Keycloak, joint par Envoy pour les clés JWKS, parle HTTP dans le cluster.

## Coûts estimés

Tarifs à la demande `us-east-1`, hors trafic sortant (faible ici) :

| Ressource                     | Quantité | $ par heure |
| ----------------------------- | -------- | ----------- |
| Plan de contrôle EKS          | 1        | 0,100       |
| Instances `t3.large`          | 4        | 0,333       |
| Disques gp3 (40 Gio par nœud) | 160 Gio  | 0,018       |
| Network Load Balancer (+ LCU) | 2        | ~0,056      |
| Adresses IPv4 publiques       | ~8       | 0,040       |
| **Total**                     |          | **~0,55**   |

Avec staging seul sur 2 nœuds (COL-25) : environ 0,32 $/h. Une NAT Gateway par zone aurait ajouté 0,09 $/h. Le cluster est facturé même nœuds arrêtés (fin de session du lab) : le détruire après usage.

## Procédure

Prérequis : session du Learner Lab démarrée, identifiants copiés dans `~/.aws/credentials` (**AWS Details**, **AWS CLI**), région `us-east-1` ; `aws`, `terraform`, `kubectl`, `helm`, `jq`, `openssl`, `envsubst`, `docker`.

### Création : `infra/aws/up.sh`

```bash
infra/aws/up.sh
# Variantes : ENVIRONMENTS=staging, STAGING_REVISION=<branche>, PRODUCTION_REVISION=<branche>, NODE_COUNT=4
```

Idempotent, environ 35 minutes la première fois (dont 12 à 15 pour EKS) :

1. pour chaque environnement, lit `values-image.yaml` sur sa branche (`develop`, `main`) et vérifie que les quatre images sont publiques sur GHCR. **Une branche qui ne contient pas encore le chart est ignorée** : c'est le cas de `main` avant la première fusion de `develop` ;
2. `terraform apply` (état local `infra/terraform/aws/terraform.tfstate`, ignoré par Git), puis `aws eks update-kubeconfig` (contexte `collector-eks`), porte le node group à `NODE_COUNT` nœuds (4 par défaut, jamais réduit) et attend qu'ils soient `Ready` (25 minutes au plus, cause affichée si le node group est dégradé, voir [Redémarrage de la session](#redémarrage-de-la-session)) ;
3. installe local-path-provisioner, metrics-server, Envoy Gateway et la GatewayClass commune, cert-manager et l'autorité du cluster, le RabbitMQ Cluster Operator (manifestes vérifiés par empreinte SHA-256), Argo CD et son projet `collector`, puis kube-prometheus-stack ([`observabilite.md`](observabilite.md)) ;
4. supprime les volumes local-path dont le nœud n'existe plus ;
5. pour chaque environnement : mots de passe générés une fois (Secret `platform-credentials`) et Secrets des applications ; Application avec la Gateway seule, nom DNS du NLB, certificat ; PostgreSQL, Mailpit, RabbitMQ et Keycloak ; Application complète, attendue `Synced` et `Healthy` ; vérifications en HTTPS (catalogue, page d'accueil, 401 sans jeton, realm Keycloak, `/metrics` non routé).

La release Helm de staging installée par COL-25 est reprise sans interruption : `up.sh` supprime seulement l'historique de Helm (Secrets `sh.helm.release.*`), et Argo CD adopte les ressources existantes, NLB compris.

### GitOps : Argo CD et mise à jour des images

| Application            | Namespace    | Branche   | Fichiers de valeurs                                                        |
| ---------------------- | ------------ | --------- | -------------------------------------------------------------------------- |
| `collector-staging`    | `staging`    | `develop` | `values-staging.yaml`, `infra/aws/values-eks.yaml`, `values-image.yaml`    |
| `collector-production` | `production` | `main`    | `values-production.yaml`, `infra/aws/values-eks.yaml`, `values-image.yaml` |

Le modèle [`infra/argocd/application.yaml`](../infra/argocd/application.yaml) est versionné ; `up.sh` n'y remplace que ce que Git ne peut pas connaître : l'adresse du NLB (émetteur des jetons, `APP_URL`, Keycloak) et le namespace (JWKS lues par Envoy). Le projet [`collector`](../infra/argocd/project.yaml) n'admet que ce dépôt, ces deux namespaces et aucune ressource de cluster. Un changement fait à la main dans le cluster est annulé (self-heal), une ressource retirée du chart est supprimée (prune).

Mise à jour des images ([ADR 0016](adr/0016-mise-a-jour-des-images-par-pull-request.md)) :

```mermaid
flowchart LR
  pr["PR fusionnée<br/>dans develop"] --> img["images.yml :<br/>build, Trivy, GHCR<br/>sha-abc1234"]
  img --> dpr["PR « staging sur sha-abc1234 »<br/>(values-image.yaml)"]
  dpr -- "CI verte, fusion" --> stg["Argo CD :<br/>staging"]
  stg --> rel["PR develop → main"]
  rel -- "fusion" --> prd["Argo CD :<br/>production, mêmes images"]
```

À faire une fois dans GitHub pour que la pull request de déploiement soit ouverte :

1. **Settings → Developer settings → Personal access tokens → Fine-grained tokens** : un jeton limité au dépôt `collector-shop`, permissions **Contents : Read and write** et **Pull requests : Read and write**, avec une date d'expiration ;
2. dans le dépôt, **Settings → Secrets and variables → Actions** : secret `DEPLOY_PR_TOKEN` avec ce jeton ;
3. facultatif : **Settings → General → Allow auto-merge**, pour que la pull request soit fusionnée dès que la CI passe (sinon, la fusionner à la main).

Sans le secret, le job `staging-pr` le signale et s'arrête sans échec ; `values-image.yaml` peut alors être modifié par une pull request ordinaire.

Interface d'Argo CD, jamais exposée (Service `ClusterIP`, pas d'Ingress) :

```bash
kubectl --context collector-eks -n argocd port-forward svc/argocd-server 8443:443
# https://localhost:8443 (certificat auto-signé d'Argo CD), utilisateur admin, mot de passe :
kubectl --context collector-eks -n argocd get secret argocd-initial-admin-secret -o jsonpath='{.data.password}' | base64 -d
```

### Vérifications

Les commandes exactes, avec l'adresse publique, sont affichées à la fin d'`up.sh`.

```bash
export CURL_CA_BUNDLE=infra/aws/.generated/ca.crt
PUBLIC_URL=https://<nom DNS du NLB>
ENV=staging   # ou production
BASE_URL=$PUBLIC_URL/api/catalog KEYCLOAK_URL=$PUBLIC_URL/keycloak NS=$ENV KUBE_CONTEXT=collector-eks \
  KEYCLOAK_ADMIN_PASSWORD="$(kubectl --context collector-eks -n $ENV get secret platform-credentials \
    -o jsonpath='{.data.KEYCLOAK_ADMIN_PASSWORD}' | base64 -d)" \
  infra/k8s/lab/test-auth.sh
```

`test-auth.sh` lit les événements sur le RabbitMQ du cluster (RabbitmqCluster du namespace, par un port-forward vers un port local libre) et, à défaut, sur celui de docker compose. Il attend la publication de l'article soumis par la modération plutôt que de vérifier son absence immédiate du catalogue : sur EKS, moderation-service l'approuvait avant la lecture suivante, ce qui rendait l'ancienne vérification aléatoire.

### Résultats de COL-26 et COL-27

22 décembre 2026, 4 nœuds `t3.large`, images `sha-3515bda`. Le temps des essais, les deux Applications suivaient la branche de la pull request : `main` ne contient pas encore le chart.

| Vérification                                                         | Résultat                                                                                                                                                       |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Reprise de la release Helm de staging par Argo CD                    | sans interruption ni recréation : même NLB, même adresse                                                                                                       |
| `collector-staging`, `collector-production`                          | `Synced`, `Healthy`                                                                                                                                            |
| GitOps                                                               | push de `values-image.yaml` (`sha-2c77a91` → `sha-3515bda`) : les deux environnements redéployés par Argo CD, sans autre commande                              |
| Vérifications d'`up.sh` (HTTPS, 401, Keycloak, `/metrics` non routé) | OK sur les deux adresses, chacune avec son certificat                                                                                                          |
| `test-auth.sh`                                                       | **19/19** en staging et **19/19** en production                                                                                                                |
| 3 nœuds                                                              | **insuffisants** : 4 pods de production restés `Pending` (« Insufficient cpu », environ 6,5 vCPU de requêtes pour 5,8 allouables) ; node group passé à 4 nœuds |

Le test de charge, depuis le cluster et depuis le poste, est dans [`observabilite.md`](observabilite.md#résultats-du-22-décembre-2026).

### Résultats de COL-25 (22 décembre 2026)

Cluster à 2 nœuds `t3.large`, images `sha-ae8b4d9`.

| Vérification                                                                                                  | Résultat                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pages publiques en HTTPS (catalogue, accueil)                                                                 | 200, certificat de l'autorité du cluster vérifié (`--cacert`)                                                                                                                                                 |
| API protégée sans jeton                                                                                       | 401 (Envoy)                                                                                                                                                                                                   |
| Connexion par l'application web                                                                               | `/auth/login` → page de connexion Keycloak → `/auth/callback` → cookies de session ; « Se déconnecter » affiché, `/compte/notifications` et `/compte/preferences` en 200 (307 vers la connexion sans session) |
| `test-auth.sh` (JWT, rôles, boutique, soumission, modération, publication, événement RabbitMQ, NetworkPolicy) | **19/19** (et 19/19 sur le labo k3d)                                                                                                                                                                          |

Test de charge [`tests/load/catalogue.js`](../tests/load/catalogue.js), lancé depuis un poste en France (k6 2.4.0, autorité du cluster par `SSL_CERT_FILE`) :

| Mesure                         | EKS (depuis la France)                 | Labo k3d (local, pour mémoire) | Seuil    |
| ------------------------------ | -------------------------------------- | ------------------------------ | -------- |
| Requêtes                       | 36 277 en 5 min (120 par seconde)      | 48 402 (161 par seconde)       |          |
| Durée p95                      | **373 ms** (médiane 124 ms, max 1,8 s) | 71 ms                          | < 300 ms |
| Erreurs HTTP                   | 0,00 % (3 sur 36 277)                  | 0,00 %                         | < 1 %    |
| catalog-service                | 2 → 3 → 4 → 5 pods en 2 minutes        | 2 → 5                          |          |
| web                            | 2 → 4 → 5 pods en 1 minute             | 2 → 5                          |          |
| CPU des nœuds (le plus chargé) | 78 % au palier de 100 utilisateurs     | (un seul nœud)                 |          |

Le seuil de latence **n'est pas tenu** depuis la France. Le temps de réponse à vide, connexion réutilisée, y est déjà de 131 ms (442 ms pour la première requête : TCP et TLS à travers l'Atlantique) : le réseau compte pour plus du tiers du p95. Au palier, catalog-service et web sont au maximum de 5 pods et au-dessus de leur cible (140-150 % et 250-265 % de leur requête CPU) ; aucun pod n'est resté en attente, et les nœuds ne passent pas de 2 à 4 sans autoscaler (voir les limites). Pistes, non mesurées ici : lancer k6 depuis `us-east-1` pour isoler le réseau, relever `maxReplicas` et les requêtes CPU (`values-production.yaml`), ou passer à 3 nœuds.

Une première exécution, interrompue par la mise en veille du poste (une heure sans réseau), a été écartée ; la seconde a été lancée sous `systemd-inhibit`.

### Destruction : `infra/aws/down.sh`

```bash
infra/aws/down.sh
```

1. supprime les Applications Argo CD, qui emportent leurs ressources dont la Gateway, donc le Service LoadBalancer du proxy (supprimer le Service seul ne suffit pas, Envoy Gateway le recréerait) ; à défaut, supprime directement les Gateways des deux namespaces ; puis les autres Services LoadBalancer, les clusters RabbitMQ et toutes les PVC ;
2. attend la disparition des répartiteurs du VPC, et les supprime par l'API AWS si le cluster ne répond plus, ainsi que leurs groupes de sécurité `k8s-*` : sans cela, `terraform destroy` échoue sur les sous-réseaux et l'Internet Gateway encore utilisés ;
3. `terraform destroy` ;
4. vérifie qu'il ne reste ni cluster, ni instance EC2, ni répartiteur (NLB, ALB, Classic), ni volume EBS (du projet, de Kubernetes ou non attaché), ni IP élastique, ni NAT Gateway, ni VPC du projet ; sinon il échoue en listant ce qui reste.

## Alertes de sécurité acceptées

| Alerte                                                     | Outil                      | Justification                                                                                                                                                   |
| ---------------------------------------------------------- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AWS-0040 : API du cluster publique                         | Trivy                      | sans VPN ni bastion (budget), le poste de l'opérateur n'a pas d'autre accès ; l'API n'accepte que son adresse (AWS-0041, ouverture à `0.0.0.0/0`, est corrigée) |
| S6329 : adresse IP publique des nœuds                      | SonarCloud                 | sans NAT Gateway, c'est leur seul accès sortant (GHCR, API EKS) ; rien n'entre sans être autorisé par le groupe de sécurité du cluster                          |
| KSV-0014 : système de fichiers de Keycloak inscriptible    | Trivy (HIGH, non bloquant) | `kc.sh start` sans image préconstruite écrit dans son répertoire d'installation au démarrage ; une image Keycloak construite (`kc.sh build`) le permettrait     |
| KSV-0109 : mots de passe dans la ConfigMap `postgres-init` | Trivy (HIGH, non bloquant) | faux positif : le script ne contient que des variables psql, les valeurs viennent du Secret `platform-credentials`                                              |

## Redémarrage de la session

En fin de session, le Learner Lab arrête les instances. Au redémarrage, l'Auto Scaling Group du node group les remplace par de nouvelles, et deux choses peuvent se produire. `up.sh` gère les deux ; il suffit de le relancer.

**Nœuds qui ne démarrent pas** (node group `DEGRADED`, `AsgInstanceLaunchFailures`, « Client.InternalError: Client error on launch »). Constaté le 22 décembre 2026 dans les minutes qui ont suivi un redémarrage de session ; CloudTrail montre la cause :

- le disque racine des nœuds est chiffré par le launch template (`encrypted = true`, gp3 de 40 Gio, clé gérée par AWS `aws/ebs`, pas de `kms_key_id`) ; le chiffrement EBS par défaut du compte est désactivé ;
- à chaque lancement, l'Auto Scaling Group crée sans erreur les autorisations KMS du volume, mais le rôle interne d'EC2 qui démarre l'instance se voit refuser `kms:Decrypt` sur `aws/ebs` (« no resource-based policy allows ») deux secondes plus tard, et l'instance est arrêtée ;
- le rôle des nœuds n'intervient pas : `LabEksNodeRole` n'a aucun droit KMS (simulation IAM), et n'en a pas besoin, EC2 déchiffrant le volume avant que le système ne démarre.

Le chiffrement n'est pas en cause en lui-même : une quinzaine de minutes plus tard, sans aucun changement, l'Auto Scaling Group a relancé seul les deux nœuds avec le même launch template. Trois groupes de test lancés au même moment (volume chiffré par `aws/ebs`, chiffré par une clé gérée par le client dont la politique autorise le rôle lié d'Auto Scaling, non chiffré) ont tous démarré. Le chiffrement est donc conservé : une clé gérée par le client n'aurait pas évité ce délai (elle passe aussi par des autorisations KMS) et coûte 1 $ par mois, et retirer le chiffrement affaiblirait la configuration pour un incident passager. `up.sh` attend les nœuds et affiche la cause relevée par EKS pendant que l'Auto Scaling Group retente. S'ils ne sont toujours pas prêts après 25 minutes, consulter les refus KMS dans CloudTrail :

```bash
aws cloudtrail lookup-events --lookup-attributes AttributeKey=EventSource,AttributeValue=kms.amazonaws.com \
  --max-results 50 --query 'Events[].CloudTrailEvent' --output text | jq -r 'select(.errorCode) | [.eventTime, .eventName, .errorCode] | @tsv'
```

**Volumes perdus** : les volumes local-path des nœuds remplacés ont disparu avec leurs disques, et les pods de PostgreSQL et RabbitMQ resteraient en attente d'un nœud qui n'existe plus. `up.sh` supprime ces PVC et PV pour qu'ils soient recréés vides ; PostgreSQL se réinitialise depuis le Secret `platform-credentials`, Keycloak réimporte le realm. Les articles et boutiques créés lors de la session précédente sont perdus.

## Limites du Learner Lab

| Limite                                             | Effet et parade                                                                                                                                                                                                                                                                                                           |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pas de création de rôle IAM ni de fournisseur OIDC | pas d'IRSA ni de Pod Identity : rôles du lab trouvés par motif ; pas de pilote EBS CSI (local-path) ; pas d'AWS Load Balancer Controller (contrôleur de service intégré d'EKS, NLB)                                                                                                                                       |
| Types d'instances limités                          | `t3.large` autorisé, `t3.xlarge` refusé (`run-instances --dry-run`) ; 35 pods au plus par `t3.large` (VPC CNI)                                                                                                                                                                                                            |
| Pas d'autoscaler de nœuds                          | Cluster Autoscaler et Karpenter demandent un rôle IAM dédié : le node group reste au nombre souhaité (4, le maximum), fixé par `up.sh` (`NODE_COUNT`) ; une charge plus forte ne peut pas être absorbée par des nœuds supplémentaires                                                                                     |
| Session de 4 heures                                | identifiants expirés : `up.sh` et `down.sh` échouent tôt ; relancer la session et recopier les identifiants. Les instances sont arrêtées en fin de session, le plan de contrôle et le NLB restent facturés ; au redémarrage, nœuds remplacés et données perdues ([Redémarrage de la session](#redémarrage-de-la-session)) |
| Budget limité                                      | environ 0,55 $/h : détruire l'environnement (`down.sh`) après chaque séance                                                                                                                                                                                                                                               |
| Pas de nom de domaine                              | autorité auto-signée, alerte du navigateur ; nom DNS du NLB qui change à chaque recréation                                                                                                                                                                                                                                |
| `servicequotas:GetServiceQuota` refusé             | quota de vCPU non lisible ; 4 `t3.large` (8 vCPU) sont acceptés                                                                                                                                                                                                                                                           |

Les comptes de test du realm (`acheteur`, `vendeur`, `admin`, mot de passe identique à l'identifiant) et le client `collector-tests` (grant password) sont importés tels quels : acceptable pour un staging éphémère, à retirer avant tout environnement ouvert.
