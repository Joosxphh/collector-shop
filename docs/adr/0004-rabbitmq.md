# ADR 0004 : RabbitMQ pour la communication asynchrone

- Statut : acceptée (COL-30)
- Date : 2026-12-16
- Validation : [protocole d'expérimentation COL-30](../experiments/col-30-rabbitmq-kubernetes.md)

## Contexte

Les services doivent réagir aux changements des autres sans couplage fort : une annonce soumise doit être modérée, une annonce approuvée doit être publiée, chaque étape doit déclencher des notifications. Un service indisponible ne doit pas bloquer les autres.

## Décision

Utiliser **RabbitMQ 4** comme courtier de messages, avec :

- un exchange unique de type **topic** nommé `collector.events` ;
- une clé de routage égale au type d'événement (`article.submitted`, `article.approved`, `article.rejected`, `article.published`, `article.price_changed`, `fraud.alert`) ;
- une file durable par service consommateur, liée aux clés qui l'intéressent (par exemple `article.*`) ;
- une enveloppe commune (`eventId`, `type`, `version`, `occurredAt`, `source`, `correlationId`, `payload`) définie dans `@collector/contracts`.

## Alternatives écartées

- **Appels HTTP synchrones** : couplage temporel, pannes en cascade, difficile à étendre à de nouveaux consommateurs.
- **Apache Kafka** : très performant et rejouable, mais lourd à opérer et surdimensionné pour le volume du POC.
- **Redis Streams ou NATS** : plus légers, mais moins de fonctionnalités de routage et une console d'administration moins complète que celle de RabbitMQ.

## Conséquences

- Les producteurs ignorent leurs consommateurs ; ajouter un abonné ne modifie aucun service existant.
- Les consommateurs doivent être idempotents (déduplication sur `eventId`) car la livraison est au moins une fois.
- Il faudra gérer les messages en échec (files de lettres mortes) et versionner les contrats.
- La console de gestion est disponible en local sur le port 15673.
