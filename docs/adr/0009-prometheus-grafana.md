# ADR 0009 : Prometheus et Grafana pour l'observabilité

- Statut : acceptée
- Date : 2026-12-16

## Contexte

Dans une architecture distribuée, il faut savoir rapidement quel service est lent ou en erreur, suivre la longueur des files RabbitMQ et vérifier l'effet d'un déploiement.

## Décision

- Chaque service exposera des métriques au format **Prometheus** (latence et nombre de requêtes HTTP, erreurs, messages traités).
- RabbitMQ et PostgreSQL seront surveillés via leurs exportateurs.
- **Prometheus** collecte les métriques dans le cluster et **Grafana** fournit les tableaux de bord et les alertes.
- L'ensemble est installé via la pile `kube-prometheus-stack`.

## Alternatives écartées

- **Pile ELK ou EFK seule** : centrée sur les journaux, moins adaptée aux métriques et aux alertes de seuil.
- **Datadog ou New Relic** : complets, mais payants et externes au cluster.
- **Uniquement les journaux des conteneurs** : insuffisant pour mesurer des tendances ou déclencher des alertes.

## Conséquences

- Il faudra ajouter un point `/metrics` à chaque service.
- Les tableaux de bord Grafana devront être versionnés pour être reproductibles.
- Le traçage distribué (OpenTelemetry) et la centralisation des journaux (Loki) restent à décider dans un ADR ultérieur.
