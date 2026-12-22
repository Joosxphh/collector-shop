# Observabilité et montée en charge (EKS)

Supervision des environnements staging et production sur EKS ([`deploiement-aws.md`](deploiement-aws.md)), selon l'[ADR 0009](adr/0009-prometheus-grafana.md) : métriques des services, de la gateway et du cluster dans Prometheus, tableau de bord Grafana versionné, alerte sur l'objectif de service, test de charge lancé dans le cluster.

| Élément                              | Emplacement                                                                                                                                        |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Métriques des services NestJS        | [`packages/metrics`](../packages/metrics) (`@collector/metrics`, prom-client)                                                                      |
| Collecte des services                | `metrics` et `templates/servicemonitor.yaml` du chart [`infra/helm/collector`](../infra/helm/collector)                                            |
| Pile de supervision                  | [`infra/monitoring/kube-prometheus-stack-values.yaml`](../infra/monitoring/kube-prometheus-stack-values.yaml) (chart 96.9.3, installé par `up.sh`) |
| Collecte d'Envoy                     | [`infra/monitoring/podmonitor-envoy.yaml`](../infra/monitoring/podmonitor-envoy.yaml)                                                              |
| Tableau de bord                      | [`infra/monitoring/dashboards/collector-services.json`](../infra/monitoring/dashboards/collector-services.json)                                    |
| Alerte et ses tests                  | [`infra/monitoring/alerts.yaml`](../infra/monitoring/alerts.yaml), [`alerts.test.yaml`](../infra/monitoring/alerts.test.yaml)                      |
| Test de charge dans le cluster       | [`infra/aws/load-test.sh`](../infra/aws/load-test.sh), [`infra/aws/k8s/k6-job.yaml`](../infra/aws/k8s/k6-job.yaml)                                 |
| Scénario (commun au poste et au Job) | [`tests/load/catalogue.js`](../tests/load/catalogue.js)                                                                                            |

## Architecture

```mermaid
flowchart LR
  subgraph app["staging, production"]
    svc["catalog-service, moderation-service,<br/>notification-service<br/>:9464/metrics"]
    web["web"]
  end
  subgraph egs["envoy-gateway-system"]
    envoy["proxys Envoy<br/>:19001/stats/prometheus"]
  end
  subgraph mon["monitoring"]
    prom["Prometheus<br/>(2 jours, emptyDir)"]
    ksm["kube-state-metrics<br/>(HPA, pods)"]
    ne["node-exporter,<br/>cAdvisor (kubelet)"]
    graf["Grafana<br/>(tableau de bord versionné)"]
    am["Alertmanager"]
  end
  subgraph lt["load-test"]
    k6["Job k6<br/>catalogue.js"]
  end

  prom -- "ServiceMonitor" --> svc
  prom -- "PodMonitor" --> envoy
  prom --> ksm & ne
  prom -- "CollectorLatenceOuErreurs" --> am
  graf --> prom
  k6 -- "HTTPS, adresse publique" --> envoy
  envoy --> svc & web
```

### Métriques collectées

| Source                    | Métriques utiles                                                                                                                                                                                                      | Étiquettes                                                                                                               |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| services NestJS           | `http_server_request_duration_seconds` (histogramme : `_count` pour les requêtes, `_bucket` pour les centiles, seau à 0,3 s), métriques du processus Node (`process_cpu_seconds_total`, mémoire, boucle d'événements) | `method`, `route` (modèle : `/articles/:id`, `non_routee` pour un 404 du routeur), `status_code`, `namespace`, `service` |
| proxys Envoy              | `envoy_cluster_upstream_rq_time` (histogramme, en ms), `envoy_cluster_upstream_rq_xx` (par classe de code)                                                                                                            | `envoy_cluster_name` = `httproute/<namespace>/<route>/rule/<n>`                                                          |
| kube-state-metrics        | `kube_horizontalpodautoscaler_status_current_replicas`, `_desired_replicas`, `kube_pod_container_resource_requests`                                                                                                   | `namespace`, `horizontalpodautoscaler`, `container`                                                                      |
| kubelet (cAdvisor), nœuds | `container_cpu_usage_seconds_total`, `node_cpu_seconds_total`                                                                                                                                                         | `namespace`, `pod`, `container`, `instance`                                                                              |

`web` (Next.js) n'a pas de métriques propres : sa latence et ses erreurs sont lues sur Envoy, qui mesure la durée entre le proxy et chaque backend.

### Sécurité

- **Port dédié aux métriques.** Les services exposent `/metrics` sur le port 9464 (`METRICS_PORT`, posé par le chart). Ce port n'est désigné par aucune route de la gateway : `GET /metrics` par l'adresse publique répond 404, ce que vérifie `up.sh`. Hors du chart, sans `METRICS_PORT`, aucun port n'est ouvert : en développement local, les services partagent la machine.
- **NetworkPolicy.** Le chart n'ouvre ce port qu'aux pods `app.kubernetes.io/name=prometheus` du namespace `monitoring`. Le port de l'API reste réservé aux proxys Envoy, et `moderation-service` ne reçoit rien d'autre.
- **Interfaces non exposées.** Grafana, Prometheus et Alertmanager n'ont ni Ingress ni répartiteur : accès par port-forward uniquement. Le mot de passe de Grafana est généré par `up.sh` (Secret `grafana-admin`) et ne reprend jamais la valeur par défaut du chart.

## Accès par port-forward

```bash
# Grafana : http://localhost:3000, utilisateur admin
kubectl --context collector-eks -n monitoring port-forward svc/kps-grafana 3000:80
kubectl --context collector-eks -n monitoring get secret grafana-admin -o jsonpath='{.data.admin-password}' | base64 -d

# Prometheus : http://localhost:9090 (Status > Targets, Alerts)
kubectl --context collector-eks -n monitoring port-forward svc/kps-prometheus 9090:9090

# Alertmanager : http://localhost:9093
kubectl --context collector-eks -n monitoring port-forward svc/kps-alertmanager 9093:9093
```

## Tableau de bord « Collector.shop, services »

Rangé par `up.sh` dans la ConfigMap `collector-dashboards` (étiquette `grafana_dashboard=1`), lue par le sidecar de Grafana : toute modification passe par le fichier JSON du dépôt. Variable **Environnement** : `staging` ou `production`. Rafraîchissement : 10 secondes.

| Rangée          | Panneaux, une courbe par service                                                                                                          |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| en tête         | **Pods par service** (valeur courante de chaque HPA)                                                                                      |
| Services NestJS | requêtes par seconde, **latence p95** (ligne rouge à 300 ms), **taux d'erreur 5xx** (ligne à 1 %), hors sondes `/health`                  |
| Gateway Envoy   | les mêmes, vus par le proxy, pour chaque backend, `web` compris                                                                           |
| Ressources      | CPU consommé (cœurs), **CPU rapporté à la requête CPU** (calcul du HPA, ligne à 70 %), **pods actuels et voulus** (ligne à `maxReplicas`) |

Les seaux d'Envoy passent de 250 à 500 ms : son p95 est interpolé entre les deux. Celui des services NestJS a un seau exactement à 300 ms.

## Alerte `CollectorLatenceOuErreurs`

[`alerts.yaml`](../infra/monitoring/alerts.yaml) (PrometheusRule) calcule, par namespace et par service, sur 5 minutes et pour deux sources (`source="service"` pour prom-client, `source="gateway"` pour Envoy) :

- `collector:requests:rate5m` : requêtes par seconde ;
- `collector:request_duration_seconds:p95_5m` : latence p95 ;
- `collector:request_errors:ratio_5m` : part des réponses 5xx.

L'alerte se déclenche quand **p95 > 300 ms ou erreurs > 1 % pendant 5 minutes**, et seulement au-delà de 0,1 requête par seconde : une requête lente isolée ne suffit pas. Son étiquette `condition` dit quel seuil est franchi. Elle est visible dans Prometheus (**Alerts**), dans Alertmanager et dans Grafana (**Alerting**). Aucun destinataire n'est configuré (email, Slack) : l'ajouter dans `alertmanager.config` des values.

Tests (promtool) : un service lent, un service en erreur et un service lent mais peu sollicité, qui ne déclenche pas l'alerte.

```bash
mkdir -p /tmp/promtool && cp infra/monitoring/alerts.test.yaml /tmp/promtool/
python3 -c "import yaml; yaml.safe_dump(yaml.safe_load(open('infra/monitoring/alerts.yaml'))['spec'], open('/tmp/promtool/collector-slo.rules.yaml', 'w'), allow_unicode=True)"
docker run --rm --entrypoint /bin/promtool -v /tmp/promtool:/w -w /w quay.io/prometheus/prometheus:v3.17.0 test rules alerts.test.yaml
```

## Dimensionnement

Requêtes et limites de la pile, pour 2 à 4 nœuds `t3.large` :

| Composant           | Requêtes CPU, mémoire | Limites      | Remarque                                      |
| ------------------- | --------------------- | ------------ | --------------------------------------------- |
| Prometheus          | 200m, 768 Mi          | 1, 1,5 Gi    | rétention 2 jours ou 3 Go, `emptyDir` de 4 Gi |
| Grafana             | 50m, 192 Mi           | 500m, 384 Mi | sans persistance (tableaux de bord dans Git)  |
| Alertmanager        | 10m, 32 Mi            | 100m, 128 Mi |                                               |
| Prometheus Operator | 50m, 64 Mi            | 300m, 192 Mi |                                               |
| kube-state-metrics  | 20m, 64 Mi            | 200m, 192 Mi |                                               |
| node-exporter       | 20m, 32 Mi par nœud   | 200m, 64 Mi  |                                               |

Soit environ 0,4 vCPU et 1,3 Gio de requêtes. Les composants du plan de contrôle gérés par AWS (etcd, scheduler, controller-manager) et kube-proxy ne sont pas joignables sur EKS : leur collecte et leurs règles sont désactivées, sinon ils seraient signalés absents en permanence.

## Test de charge dans le cluster

```bash
infra/aws/load-test.sh staging        # ou production
```

Le script range le scénario [`tests/load/catalogue.js`](../tests/load/catalogue.js) et l'autorité du cluster dans des ConfigMap du namespace `load-test`. Il lance le Job k6 (`grafana/k6:2.4.0`, 0,5 à 1 vCPU, sans privilèges), relève le nombre de pods de chaque HPA toutes les 10 secondes, puis affiche le résumé de k6, le maximum de pods et la charge des nœuds. Le Job vise l'adresse publique de l'environnement depuis `us-east-1` : même chemin qu'un visiteur (NLB, TLS, Envoy), sans le trajet transatlantique. Code de sortie 99 si un seuil n'est pas tenu.

Même scénario depuis un poste :

```bash
docker run --rm -e BASE_URL=https://<nom DNS du NLB> -e SSL_CERT_FILE=/ca/ca.crt \
  -v "$PWD/infra/aws/.generated:/ca:ro" -v "$PWD/tests/load:/scripts:ro" grafana/k6:2.4.0 run /scripts/catalogue.js
```

## Résultats du 22 décembre 2026

Staging, 4 nœuds `t3.large`, images `sha-3515bda`, montée à 100 utilisateurs virtuels en 2 min 30, palier de 2 minutes. Les HPA étaient à 2 pods au départ de chaque test.

| Mesure                                          | Job k6 dans le cluster          | Depuis le poste (France)       | Depuis le poste, COL-25 (2 nœuds) | Seuil    |
| ----------------------------------------------- | ------------------------------- | ------------------------------ | --------------------------------- | -------- |
| Requêtes en 5 minutes                           | 47 297 (157 par seconde)        | 38 912 (129 par seconde)       | 36 277 (120 par seconde)          |          |
| Durée p95 mesurée par k6                        | **113 ms**                      | **214 ms**                     | 373 ms                            | < 300 ms |
| Durée médiane mesurée par k6                    | 14 ms                           | 108 ms                         | 124 ms                            |          |
| Erreurs HTTP                                    | 0,00 % (1 sur 47 297)           | 0,00 % (0)                     | 0,00 % (3)                        | < 1 %    |
| p95 côté serveur, catalog-service (prom-client) | 22 ms                           | 19 ms                          | (pas de métriques)                |          |
| p95 côté serveur, Envoy → catalog-service       | 24 ms                           | 21 ms                          |                                   |          |
| p95 côté serveur, Envoy → web                   | 227 ms (pic sur 1 min : 724 ms) | 165 ms                         |                                   |          |
| catalog-service                                 | 2 → 3 → 5 pods en 1 min 45      | 2 → 3 → 5 pods en 1 min 45     | 2 → 5                             |          |
| web                                             | 2 → 3 → 5 pods en 1 min 45      | 2 → 3 → 4 → 5 pods en 1 min 30 | 2 → 5                             |          |
| CPU du nœud le plus chargé                      | 78 %                            | 60 %                           | 78 %                              |          |
| Pods en attente                                 | aucun                           | un seul, 15 s (placement)      | aucun                             |          |
| Alerte `CollectorLatenceOuErreurs`              | non déclenchée                  | non déclenchée                 |                                   |          |

Lecture :

- **Le réseau explique l'écart entre les deux mesures.** La médiane passe de 14 ms dans le cluster à 108 ms depuis la France : environ 95 ms d'aller-retour transatlantique par requête. Côté serveur, les p95 sont proches dans les deux cas.
- **Le seuil est tenu des deux côtés.** Le p95 depuis le poste tombe de 373 ms à 214 ms par rapport à COL-25. La différence vient des nœuds : avec 4 nœuds au lieu de 2, les pods ajoutés par les HPA ne partagent plus deux machines déjà chargées, et le nœud le plus chargé reste à 60 %. Le test du cluster envoie plus de requêtes (157 par seconde, sans attente réseau), d'où 78 %.
- **web est le service le plus lent** (rendu serveur de Next.js, appels aux API) : 227 ms de p95 côté serveur, avec un pic à 724 ms sur une minute pendant la montée, avant l'arrivée des pods. Au palier, catalog-service et web sont à 5 pods, le maximum, et au-dessus de leur cible (jusqu'à 163 % et 277 % de leur requête CPU) : une charge plus forte demanderait de relever `maxReplicas` et donc les nœuds, déjà au maximum de 4.
- **Les HPA réagissent en 1 min 30 à 1 min 45** de 2 à 5 pods. Grafana affiche la même montée (panneaux « Pods », lus aussi par l'API de Grafana : `catalog-service` et `web` de 2 à 5, les deux autres à 2).

## Captures recommandées pour la vidéo

1. **Argo CD** (`https://localhost:8443`) : la liste des deux Applications `Synced` et `Healthy` ; l'arbre de `collector-staging` (Deployments, HPA, Gateway, ServiceMonitor) ; l'historique, avec le passage d'une étiquette `sha-` à la suivante après un push.
2. **Grafana, tableau de bord « Collector.shop, services »** pendant `infra/aws/load-test.sh staging`, sur les 15 dernières minutes : le panneau « Pods par service » qui passe de 2 à 5, « CPU / requête CPU » au-dessus de la ligne des 70 %, puis la latence p95 sous 300 ms et le taux d'erreur à 0.
3. **Terminal** : `kubectl --context collector-eks -n staging get hpa -w` à côté du test, puis le résumé de `load-test.sh` (seuils, pods au plus fort).
4. **Prometheus** : **Status > Targets**, toutes les cibles `up` (services des deux namespaces, proxys Envoy) ; **Alerts**, `CollectorLatenceOuErreurs` inactive, avec sa règle.
5. **Navigateur** : les adresses de staging et de production, avec chacune son nom d'hôte et son certificat, une fois l'autorité `infra/aws/.generated/ca.crt` importée.
6. **GitHub** : l'exécution du workflow Images (Trivy puis publication) et la pull request de déploiement qu'il ouvre (une fois `DEPLOY_PR_TOKEN` configuré).

## Limites

- **Données de Prometheus en mémoire du nœud** (`emptyDir`, pas d'EBS dans le Learner Lab) : perdues si le pod change de nœud. Une rétention de 2 jours suffit pour un environnement recréé à chaque séance.
- **Aucun destinataire d'alerte** configuré.
- **Ni traces ni journaux centralisés** : OpenTelemetry et Loki restent à décider (ADR 0009).
- **Métriques HTTP de moderation-service** : il ne reçoit que des messages RabbitMQ, ses métriques HTTP se limitent donc aux sondes, exclues des calculs. Des métriques de messages traités restent à ajouter.
