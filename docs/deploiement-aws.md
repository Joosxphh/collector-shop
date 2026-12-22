# Déploiement sur AWS (EKS, AWS Academy Learner Lab)

Environnement **staging** de Collector.shop sur Amazon EKS, dans le compte du Learner Lab d'AWS Academy (région `us-east-1`). Il complète le [déploiement Helm](deploiement.md) : mêmes images GHCR, même chart, avec PostgreSQL, RabbitMQ et Keycloak déployés dans le cluster.

| Élément                   | Emplacement                                                                            |
| ------------------------- | -------------------------------------------------------------------------------------- |
| Infrastructure (VPC, EKS) | [`infra/terraform/aws`](../infra/terraform/aws)                                        |
| Création et déploiement   | [`infra/aws/up.sh`](../infra/aws/up.sh)                                                |
| Destruction et contrôle   | [`infra/aws/down.sh`](../infra/aws/down.sh)                                            |
| Dépendances de staging    | [`infra/aws/k8s`](../infra/aws/k8s) (PostgreSQL, Keycloak, Mailpit, RabbitMQ, TLS)     |
| Valeurs du chart          | `values-staging.yaml` puis [`infra/aws/values-eks.yaml`](../infra/aws/values-eks.yaml) |

## Architecture

```mermaid
flowchart LR
  user(["navigateur, k6"]) -- "HTTPS 443" --> nlb["Network Load Balancer<br/>(Service du proxy Envoy)"]

  subgraph vpc["VPC 10.40.0.0/16 : 2 zones, sous-réseaux publics, sans NAT"]
    nlb --> envoy

    subgraph eks["EKS 1.37 : node group managé, 2 à 4 t3.large"]
      subgraph egs["envoy-gateway-system"]
        envoy["Envoy (2 proxys)<br/>TLS, JWT, routes"]
      end
      subgraph stg["staging"]
        web["web"]
        cat["catalog-service"]
        noti["notification-service"]
        mod["moderation-service"]
        kc["Keycloak<br/>/keycloak"]
        pg[("PostgreSQL")]
        rmq[("RabbitMQ x3<br/>Cluster Operator")]
        mail["Mailpit"]
      end
      cm["cert-manager<br/>autorité auto-signée"]
    end
  end

  envoy --> web & cat & noti & kc
  web -- "GATEWAY_URL (interne)" --> envoy
  cat & mod & noti --> pg & rmq
  kc --> pg
  noti --> mail
  ghcr[("GHCR<br/>images publiques")] -. "pull sans secret" .-> eks
```

| Couche       | Choix                                                                                                                                                                                                                                                                                                                                                                   |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Réseau       | VPC sur `us-east-1a` et `us-east-1b`, un sous-réseau public `/20` par zone, Internet Gateway ; **pas de NAT Gateway** (0,045 $/h par passerelle, plus le trafic). Les nœuds ont une IPv4 publique ; leur groupe de sécurité, créé par EKS, ne laisse entrer que le trafic du cluster et celui du répartiteur                                                            |
| Cluster      | EKS 1.37 (version la plus récente en support standard), API privée et API publique **limitée à l'adresse IPv4 du poste de l'opérateur** (relevée par `infra/aws/lib.sh` à chaque exécution, `ADMIN_CIDRS` pour une autre liste ; `0.0.0.0/0` est refusé par une validation Terraform), authentification par entrées d'accès EKS (la session du lab est administratrice) |
| Nœuds        | node group managé, Amazon Linux 2023, `t3.large` (2 vCPU, 8 Gio), 2 à 4 nœuds (2 au départ), disque gp3 chiffré de 40 Gio, IMDSv2 obligatoire                                                                                                                                                                                                                           |
| Addons EKS   | `vpc-cni` (avec l'agent NetworkPolicy, sans lequel les NetworkPolicy du chart seraient ignorées), `kube-proxy`, `coredns` ; **pas de pilote EBS CSI** (voir [Stockage](#stockage))                                                                                                                                                                                      |
| Entrée       | Envoy Gateway v1.10.1, Network Load Balancer créé par le contrôleur de service d'EKS (rôle du cluster) ; TLS terminé par Envoy, certificat cert-manager                                                                                                                                                                                                                 |
| Données      | PostgreSQL 17 (une instance, une base `collector` à un schéma par service, une base `keycloak`), RabbitMQ 4.4 à 3 nœuds (Cluster Operator, comme [COL-30](experiments/col-30-rabbitmq-kubernetes.md)), volumes local-path                                                                                                                                               |
| Identité     | Keycloak 26.8 sous `https://<hôte>/keycloak`, realm du dépôt importé au premier démarrage, base PostgreSQL                                                                                                                                                                                                                                                              |
| Applications | chart `collector` en namespace `staging`, images `ghcr.io/joosxphh/collector-shop/*:sha-<SHA court>` (dernier commit de `develop` par défaut)                                                                                                                                                                                                                           |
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
2. elle signe le certificat du nom DNS du NLB (`*.elb.us-east-1.amazonaws.com`), connu une fois le Service créé : `up.sh` installe d'abord la Gateway seule, attend ce nom, puis émet le certificat (`collector-staging-tls`) et active le listener HTTPS ;
3. le certificat de l'autorité est exporté dans `infra/aws/.generated/ca.crt` (ignoré par Git), à importer dans le navigateur, ou à passer à curl et k6.

Le listener HTTP (80) reste ouvert : `web` appelle les API par le Service interne du proxy, et Keycloak, joint par Envoy pour les clés JWKS, parle HTTP dans le cluster.

## Coûts estimés

Tarifs à la demande `us-east-1`, hors trafic sortant (faible ici) :

| Ressource                     | Quantité | $ par heure |
| ----------------------------- | -------- | ----------- |
| Plan de contrôle EKS          | 1        | 0,100       |
| Instances `t3.large`          | 2        | 0,166       |
| Disques gp3 (40 Gio par nœud) | 80 Gio   | 0,009       |
| Network Load Balancer (+ LCU) | 1        | ~0,028      |
| Adresses IPv4 publiques       | ~4       | 0,020       |
| **Total**                     |          | **~0,32**   |

Avec 4 nœuds : environ 0,49 $/h. Une NAT Gateway par zone aurait ajouté 0,09 $/h. Le cluster est facturé même nœuds arrêtés (fin de session du lab) : le détruire après usage.

## Procédure

Prérequis : session du Learner Lab démarrée, identifiants copiés dans `~/.aws/credentials` (**AWS Details**, **AWS CLI**), région `us-east-1` ; `aws`, `terraform`, `kubectl`, `helm`, `jq`, `openssl`, `envsubst`, `docker`.

### Création : `infra/aws/up.sh`

```bash
infra/aws/up.sh                       # IMAGE_TAG=sha-<court> pour une autre version
```

Idempotent, environ 25 minutes la première fois (dont 12 à 15 pour EKS) :

1. vérifie que les quatre images `sha-<SHA court de develop>` sont publiques sur GHCR ;
2. `terraform apply` (état local `infra/terraform/aws/terraform.tfstate`, ignoré par Git), puis `aws eks update-kubeconfig` (contexte `collector-eks`), et attend que le nombre de nœuds voulu soit `Ready` (25 minutes au plus, cause affichée si le node group est dégradé, voir [Redémarrage de la session](#redémarrage-de-la-session)) ;
3. installe local-path-provisioner, metrics-server, Envoy Gateway, cert-manager et le RabbitMQ Cluster Operator (manifestes vérifiés par empreinte SHA-256) ;
4. génère les mots de passe une fois (Secret `platform-credentials`), puis les Secrets des applications ;
5. installe la Gateway seule, attend le nom DNS du NLB, émet le certificat ;
6. supprime les volumes local-path dont le nœud n'existe plus, puis déploie PostgreSQL, Mailpit, RabbitMQ et Keycloak ;
7. installe le chart `collector` (`values-staging.yaml`, `values-eks.yaml`, adresses publiques), puis vérifie en HTTPS : catalogue, page d'accueil, 401 sans jeton, realm Keycloak.

### Vérifications

Les commandes exactes, avec l'adresse publique, sont affichées à la fin d'`up.sh`.

```bash
export CURL_CA_BUNDLE=infra/aws/.generated/ca.crt
PUBLIC_URL=https://<nom DNS du NLB>
BASE_URL=$PUBLIC_URL/api/catalog KEYCLOAK_URL=$PUBLIC_URL/keycloak NS=staging KUBE_CONTEXT=collector-eks \
  KEYCLOAK_ADMIN_PASSWORD="$(kubectl --context collector-eks -n staging get secret platform-credentials \
    -o jsonpath='{.data.KEYCLOAK_ADMIN_PASSWORD}' | base64 -d)" \
  infra/k8s/lab/test-auth.sh
```

`test-auth.sh` lit les événements sur le RabbitMQ du cluster (RabbitmqCluster du namespace, par un port-forward vers un port local libre) et, à défaut, sur celui de docker compose. Il attend la publication de l'article soumis par la modération plutôt que de vérifier son absence immédiate du catalogue : sur EKS, moderation-service l'approuvait avant la lecture suivante, ce qui rendait l'ancienne vérification aléatoire.

### Résultats du 22 décembre 2026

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

1. désinstalle la release (la Gateway, donc le Service LoadBalancer du proxy : supprimer le Service seul ne suffit pas, Envoy Gateway le recréerait), supprime les autres Services LoadBalancer, le cluster RabbitMQ et toutes les PVC ;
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
| Pas d'autoscaler de nœuds                          | Cluster Autoscaler et Karpenter demandent un rôle IAM dédié : le node group reste au nombre souhaité (2), à changer à la main (`aws eks update-nodegroup-config`)                                                                                                                                                         |
| Session de 4 heures                                | identifiants expirés : `up.sh` et `down.sh` échouent tôt ; relancer la session et recopier les identifiants. Les instances sont arrêtées en fin de session, le plan de contrôle et le NLB restent facturés ; au redémarrage, nœuds remplacés et données perdues ([Redémarrage de la session](#redémarrage-de-la-session)) |
| Budget limité                                      | environ 0,32 $/h : détruire l'environnement (`down.sh`) après chaque séance                                                                                                                                                                                                                                               |
| Pas de nom de domaine                              | autorité auto-signée, alerte du navigateur ; nom DNS du NLB qui change à chaque recréation                                                                                                                                                                                                                                |
| `servicequotas:GetServiceQuota` refusé             | quota de vCPU non lisible ; 4 `t3.large` (8 vCPU) sont acceptés                                                                                                                                                                                                                                                           |

Les comptes de test du realm (`acheteur`, `vendeur`, `admin`, mot de passe identique à l'identifiant) et le client `collector-tests` (grant password) sont importés tels quels : acceptable pour un staging éphémère, à retirer avant tout environnement ouvert.
