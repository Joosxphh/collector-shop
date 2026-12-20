# Expérimentation COL-30 : RabbitMQ dans Kubernetes

- Ticket : COL-30
- Branche : `feat/COL-30-rabbitmq-k8s`
- Date : 2026-12-20
- ADR concernées : [0004 RabbitMQ](../adr/0004-rabbitmq.md), [0007 Kubernetes](../adr/0007-kubernetes.md), [0012 Outbox](../adr/0012-outbox-publication-evenements.md), [0013 Paquet de messagerie](../adr/0013-paquet-messagerie-partage.md)
- Statut : terminée, décision d'adoption validée ; ADR 0004 au statut « acceptée (COL-30) » (voir [Décision](#8-décision))

## 1. Objectif et hypothèse

RabbitMQ, déployé dans Kubernetes, assure une communication asynchrone fiable entre les microservices NestJS : aucun message n'est perdu si un consommateur redémarre ou si un nœud RabbitMQ disparaît.

L'hypothèse est **validée** si les cinq scénarios suivants passent, chacun vérifié par un script :

| Scénario                             | Critère                                                                    |
| ------------------------------------ | -------------------------------------------------------------------------- |
| 1. Parcours nominal                  | article publié en moins de 5 s (US-07), temps de bout en bout mesuré       |
| 2. Perte d'un nœud RabbitMQ          | 200 articles soumis, 200 publiés, aucune perte ; temps de reprise mesuré   |
| 3. Arrêt puis retour du consommateur | les messages attendent dans la file, puis sont tous traités ; débit mesuré |
| 4. Message invalide                  | lettres mortes après le nombre d'essais prévu, sans bloquer la file        |
| 5. Message livré deux fois           | un seul effet dans chaque service                                          |

## 2. Environnement de test

### Poste

Le même que pour [COL-29](col-29-keycloak-gateway.md#poste) : Fedora 44, 8 cœurs logiques, 14 Go de mémoire, Docker 29.10.2. D'autres projets tournaient sur le poste pendant les mesures, avec une forte attente disque (voir [Limites](#7-limites)).

### Versions exactes

| Composant                 | Version                                               |
| ------------------------- | ----------------------------------------------------- |
| k3d / k3s (Kubernetes)    | v5.9.0 / v1.35.5+k3s1                                 |
| RabbitMQ Cluster Operator | v2.23.3 (empreinte SHA-256 vérifiée à l'installation) |
| cert-manager              | v1.21.4 (empreinte SHA-256 vérifiée à l'installation) |
| RabbitMQ                  | 4.4.2, Erlang 29 (`rabbitmq:4.4.2-management-alpine`) |
| PostgreSQL                | 17.12, dans docker compose                            |
| Services                  | Node.js 24, NestJS 11, amqplib 2.4                    |

### Architecture

```mermaid
flowchart LR
  client["Scripts<br/>(jetons Keycloak)"] --> gw["Envoy Gateway"]
  subgraph k3d["Cluster k3d collector-lab, namespace collector"]
    gw --> cat["catalog-service<br/>+ outbox"]
    subgraph rmq["RabbitmqCluster collector-rabbitmq"]
      ex{{"exchange collector.events"}}
      q1[["moderation.articles<br/>file quorum, 3 réplicas"]]
      q2[["catalog.moderation-results<br/>file quorum, 3 réplicas"]]
    end
    mod["moderation-service<br/>+ outbox"]
    cat -- article.submitted --> ex --> q1 --> mod
    mod -- "article.approved / rejected" --> ex --> q2 --> cat
  end
  cat --> pg[("PostgreSQL<br/>base collector_lab")]
  mod --> pg
```

- **RabbitMQ** : 3 nœuds gérés par l'opérateur, un volume de 1 Gio et 512 Mio de mémoire par nœud. Les services lisent leurs identifiants dans le Secret généré par l'opérateur.
- **Files** : de type quorum, donc répliquées sur les 3 nœuds ; un message est confirmé à l'émetteur une fois écrit sur une majorité de nœuds.
- **Base `collector_lab`** : distincte de la base de développement, que l'expérimentation ne modifie pas.
- **Réglages des services** (valeurs par défaut) : reconnexion après 2 s, nouvel essai de l'outbox après 5 s, 10 messages traités au plus en parallèle, 5 essais par message.

## 3. Étapes pour reproduire

Prérequis : ceux de COL-29 (Docker, k3d, kubectl, Helm, jq), environ 4 Go de disque libres.

```bash
pnpm infra:up                                   # PostgreSQL et Keycloak
infra/k8s/lab/setup.sh                          # labo k3d (recrée le cluster)
infra/k8s/lab/rabbitmq/install.sh               # cert-manager, opérateur, RabbitMQ, services

infra/k8s/lab/rabbitmq/01-nominal.sh            # [articles, 100]
infra/k8s/lab/rabbitmq/02-node-failure.sh       # [leader|catalog-service|moderation-service] [articles, 200] [débit/s, 20]
infra/k8s/lab/rabbitmq/03-consumer-restart.sh   # [articles, 100]
infra/k8s/lab/rabbitmq/04-invalid-message.sh
infra/k8s/lab/rabbitmq/05-duplicate.sh
```

`install.sh` est idempotent : relancé sur un labo déjà installé, il aboutit au même état. Chaque scénario crée sa catégorie et sa boutique, affiche ses mesures et se termine en erreur si une vérification échoue. Il faut les lancer l'un après l'autre. `setup.sh` ramène le labo à l'état de COL-29.

Les scénarios 1 à 5 finissent par le même contrôle d'absence de perte et de doublon : autant d'articles publiés, de décisions de modération et d'événements `article.published` que d'articles soumis, outbox vides, files et lettres mortes vides.

## 4. Méthode de mesure

- **Temps de bout en bout (scénario 1)** : chronométré par le client, de l'envoi de la requête de soumission à la première réponse 200 du catalogue public, interrogé en boucle.
- **Temps de reprise (scénario 2)** : plus long intervalle entre deux événements successifs d'un même flux après la suppression du nœud, d'après les dates enregistrées en base. À 20 articles par seconde, cet intervalle est d'environ 50 ms en temps normal.
- **Débit (scénario 3)** : nombre de décisions divisé par le temps entre la première et la dernière.

## 5. Résultats

Les cinq scénarios passent.

### Scénario 1 : parcours nominal

100 articles soumis un par un, tous publiés en moins de 5 secondes.

| Temps de bout en bout, vu du client | min    | médiane | p95    | max    |
| ----------------------------------- | ------ | ------- | ------ | ------ |
| Soumission → visible au catalogue   | 112 ms | 143 ms  | 162 ms | 197 ms |

En médiane, 32 ms séparent l'enregistrement de l'article de la décision, puis 66 ms la décision de la publication.

### Scénario 2 : suppression d'un nœud pendant l'envoi de 200 articles

Le nœud est supprimé de force 3 s après le début d'un envoi à 20 articles par seconde. Sept exécutions : **1 400 articles soumis, 1 400 acceptés (201), 1 400 publiés une seule fois, aucun message perdu**.

| Exécution | Nœud supprimé                        | Connexions coupées | Interruption des envois du catalogue | Interruption de la modération | Interruption des publications | Délai maximal d'un article | Retour des 3 réplicas |
| --------- | ------------------------------------ | ------------------ | ------------------------------------ | ----------------------------- | ----------------------------- | -------------------------- | --------------------- |
| 1         | leader                               | 0 sur 2            | 0,24 s                               | 0,23 s                        | 0,19 s                        | 0,33 s                     | 52,1 s                |
| 2         | connexion de catalog-service         | 1 sur 2            | 0,44 s                               | 0,44 s                        | 0,42 s                        | 0,58 s                     | 52,5 s                |
| 3         | leader, connexions des deux services | 2 sur 2            | 5,07 s                               | 5,07 s                        | 3,03 s                        | 5,25 s                     | 51,9 s                |
| 4         | leader, une connexion                | 1 sur 2            | 0,37 s                               | 0,35 s                        | 0,32 s                        | 3,37 s                     | 52,4 s                |
| 5         | connexion de catalog-service         | 1 sur 2            | 5,12 s                               | 5,12 s                        | 3,03 s                        | 5,18 s                     | 52,2 s                |
| 6         | leader, connexions des deux services | 2 sur 2            | 0,35 s                               | 0,35 s                        | 0,34 s                        | 0,50 s                     | 52,8 s                |
| 7         | leader, une connexion                | 1 sur 2            | 0,14 s                               | 2,15 s                        | 5,11 s                        | 5,21 s                     | 53,1 s                |

- **Reprise du service : de 0,2 à 5,1 s.** Changer de leader prend moins d'une demi-seconde. Les interruptions de 2 à 5 s viennent des délais fixes de nos services : 2 s si la première reconnexion échoue, 5 s si une publication était en cours au moment de la coupure (les journaux montrent `channel closed`, puis `Publication rétablie`).
- **Retour à 3 réplicas : environ 52 s**, pendant lesquelles le cluster fonctionne à 2 nœuds. Dans l'exécution 7, dont les étapes du pod ont été relevées, 31 s correspondent au conteneur d'initialisation de l'opérateur, qui se termine par une attente fixe (`sleep 30`), et 16 s au démarrage du nœud jusqu'à sa sonde de disponibilité.
- **L'API reste disponible** : les soumissions sont enregistrées en base avec leur événement (outbox), sans attendre RabbitMQ.
- **Des messages ont bien été livrés deux fois** : après la coupure, moderation-service a reçu de nouveau des messages déjà traités et les a ignorés (`already-processed`, exécutions 3, 4 et 6). L'idempotence est donc nécessaire, pas théorique.
- **Exécution 4** : l'envoi a duré 15,9 s au lieu de 10 et le délai maximal atteint 3,37 s sans longue interruption. Les écritures en base et les confirmations de RabbitMQ ont ralenti ensemble pendant une dizaine de secondes. La cause probable est l'attente disque du poste, mais elle n'a pas été mesurée pendant cette exécution.

### Scénario 3 : moderation-service arrêté puis relancé

| Mesure                                                 | Valeur                  |
| ------------------------------------------------------ | ----------------------- |
| Articles soumis et acceptés, consommateur arrêté       | 100 sur 100             |
| Messages en attente dans `moderation.articles`         | 100                     |
| Articles encore au statut `SOUMIS`                     | 100                     |
| Première décision après la demande de redémarrage      | 2,2 s                   |
| Traitement des 100 messages                            | 0,75 s (132 messages/s) |
| Dernier article publié après la demande de redémarrage | 4,4 s                   |

Aucune perte, aucun doublon. Une exécution précédente donnait 154 messages/s. Ce débit est celui d'un seul pod moderation-service avec ses écritures en base, pas la limite de RabbitMQ.

### Scénario 4 : message invalide

Le nombre d'essais prévu dépend du type d'échec :

| Cas                                                                                   | Essais prévus | Essais constatés | Arrivée en lettres mortes |
| ------------------------------------------------------------------------------------- | ------------- | ---------------- | ------------------------- |
| Message illisible (JSON invalide) : réessayer n'y changerait rien                     | 1             | 1                | moins de 0,4 s            |
| Message bien formé dont le traitement échoue toujours (valeur refusée par PostgreSQL) | 5             | 5                | 4,3 à 4,5 s               |

Les 4 à 5 s du second cas correspondent aux 4 attentes d'une seconde entre les essais. Le message est conservé intact dans `moderation.articles.dlq`, aucune décision n'est enregistrée, et un article valide envoyé ensuite est publié : la file n'est pas bloquée.

Le script compare aussi l'effet de `x-delivery-limit` selon la façon de rendre le message (voir la [difficulté 1](#6-difficultés-rencontrées)).

### Scénario 5 : même message livré deux fois

Le message `article.submitted` d'un article déjà publié est renvoyé à moderation-service, puis son `article.approved` à catalog-service, avec le même `eventId`. Les deux services reconnaissent le doublon dans leurs journaux. L'article (dates comprises), la décision, le prix observé et les événements émis sont identiques avant et après : **un seul effet**.

### Non-régression

`infra/k8s/lab/test-auth.sh` passe sur ce labo (19 vérifications sur 19), une fois dirigé vers le RabbitMQ du cluster (voir [Évolutions](#9-évolutions-du-labo)).

## 6. Difficultés rencontrées

1. **`x-delivery-limit` ne compte pas les messages rendus par `basic.nack`.** Avec RabbitMQ 4.4, un refus avec remise en file par `nack` augmente `x-acquired-count` mais pas `x-delivery-count`, le seul compteur comparé à la limite. Un message impossible à traiter tournerait donc sans fin. Mesure sur une file quorum limitée à 2, arrêtée après 8 livraisons :

   | Façon de rendre le message    | Livraisons | `x-acquired-count` | `x-delivery-count` | Résultat             |
   | ----------------------------- | ---------- | ------------------ | ------------------ | -------------------- |
   | `nack` avec remise en file    | 8 (arrêt)  | 7                  | 0                  | toujours en file     |
   | `reject` avec remise en file  | 3          | 2                  | 2                  | écarté par le broker |
   | canal fermé sans acquittement | 3          | 2                  | 2                  | écarté par le broker |

   **Solution :** le consommateur compte lui-même les essais (`CONSUMER_MAX_ATTEMPTS`) et refuse sans remise en file au dernier. `x-delivery-limit` reste utile comme protection si le consommateur s'arrête brutalement à chaque livraison.

2. **L'opérateur dépend de cert-manager.** Depuis la version 2.20, son manifeste contient des certificats et des webhooks. **Solution :** `install.sh` installe d'abord cert-manager, en version figée, et réessaie tant que ses webhooks ne répondent pas.

3. **Valeurs par défaut prévues pour la production.** Seuil d'alerte disque à 2 Go (atteint, il bloque tous les envois), environ 2 Gio de mémoire par nœud, délai d'arrêt de 7 jours. **Solution :** valeurs réduites et commentées dans `rabbitmq-cluster.yaml`.

4. **Labo hors service au départ : images supprimées.** Le disque du poste dépassait 85 %, seuil à partir duquel Kubernetes supprime les images inutilisées, et le DNS du nœud ne répondait plus pour les télécharger de nouveau. **Solution :** `setup.sh` relève ces seuils, car le nœud partage le disque du poste, et recrée le cluster.

5. **Compteurs de messages en retard.** Juste après l'envoi de 100 messages, RabbitMQ en annonçait 82 : les files quorum ne publient leurs statistiques que toutes les 5 s. **Solution :** les scripts attendent 6 s avant de lire un compteur et s'appuient sur la base pour les vérifications de perte.

6. **Surcharge Kustomize impossible depuis un sous-dossier.** Kustomize refuse une surcharge placée dans le dossier de sa propre base. **Solution :** `kubectl patch` avec `catalog-service.patch.yaml`.

## 7. Limites

- **Un seul nœud Kubernetes.** Les 3 nœuds RabbitMQ partagent la même machine et le même disque : le test couvre la perte d'un pod, pas celle d'une machine ni une coupure réseau. Dans ces cas, la connexion n'est pas fermée proprement et la détection peut attendre le délai de heartbeat.
- **Un seul nœud perdu à la fois.** Avec 2 nœuds perdus sur 3, les files quorum n'ont plus de majorité et s'arrêtent ; l'outbox devrait conserver les événements, mais ce cas n'a pas été testé ici.
- **PostgreSQL hors du cluster**, en un seul exemplaire : il reste un point de défaillance unique.
- **Pas de TLS** entre les services et RabbitMQ, et un seul compte RabbitMQ, administrateur, partagé par les deux services.
- **Mesures sur un poste partagé.** L'attente disque était élevée (environ 80 % du temps, relevé pendant l'exécution 7). Les temps sont des ordres de grandeur, avec peu de répétitions, et non des performances de production. Le débit maximal de RabbitMQ n'a pas été cherché.

## 8. Décision

**RabbitMQ dans Kubernetes est adopté ; l'ADR 0004 passe au statut « acceptée (COL-30) ».**

- L'hypothèse est vérifiée : aucun message perdu, ni à l'arrêt du consommateur, ni lors des sept suppressions de nœud.
- Cette garantie tient à l'ensemble outbox, files quorum, acquittement manuel et idempotence. RabbitMQ seul ne suffirait pas.
- Le temps de bout en bout (162 ms au p95) est très inférieur aux 5 s exigées par l'US-07, et une panne de nœud le porte à 5,2 s au pire.
- L'opérateur réduit l'exploitation à un manifeste court et recrée seul le nœud perdu.

### Comparaison rapide avec Kafka

Comparaison sur documentation ; Kafka n'a pas été testé.

| Critère                  | RabbitMQ                                     | Kafka                                             |
| ------------------------ | -------------------------------------------- | ------------------------------------------------- |
| Modèle                   | files, message retiré après acquittement     | journal conservé, relecture possible              |
| Routage                  | par clé, dans le broker (exchange topic)     | par topic, filtrage dans le consommateur          |
| Échecs et lettres mortes | intégrés au broker                           | à développer côté consommateur (ou Kafka Connect) |
| Parallélisme             | ajout libre de consommateurs sur une file    | limité par le nombre de partitions                |
| Point fort               | tâches et événements métier, volumes modérés | très hauts débits, historique, traitement de flux |

Nos besoins (routage par type d'événement, nouveaux essais, lettres mortes, volume modéré) correspondent à RabbitMQ. Kafka serait à réétudier s'il fallait rejouer l'historique des événements ou absorber un débit bien supérieur.

### Conditions avant la production

1. répartir les nœuds RabbitMQ sur au moins 3 machines (anti-affinité) ;
2. activer TLS et créer un compte à droits limités par service ;
3. surveiller la longueur des files et alerter dès qu'un message arrive en lettres mortes (ADR 0009) ;
4. relancer l'outbox dès la reconnexion, sans attendre le délai de 5 s, pour raccourcir la reprise.

## 9. Évolutions du labo

Après `install.sh`, catalog-service publie sur le RabbitMQ du cluster et non plus sur celui de docker compose. La vérification d'événement de `test-auth.sh` doit donc viser l'API de gestion du cluster :

```bash
kubectl -n collector port-forward svc/collector-rabbitmq 15698:15672 &
secret() { kubectl -n collector get secret collector-rabbitmq-default-user -o "jsonpath={.data.$1}" | base64 -d; }
RABBITMQ_API=http://localhost:15698/api RABBITMQ_USER="$(secret username)" \
  RABBITMQ_PASSWORD="$(secret password)" infra/k8s/lab/test-auth.sh
```

`install.sh` déploie aussi notification-service (COL-18 à COL-20), exposé sur `http://localhost:8080/api/notification` : `/health` est public, le reste exige un jeton. Ses emails arrivent dans le Mailpit de docker compose (http://localhost:8026), par un relais ouvert par le script. Le parcours de bout en bout, de la soumission d'un article à la notification et à l'email, se vérifie avec :

```bash
infra/k8s/lab/rabbitmq/06-notifications.sh
```
