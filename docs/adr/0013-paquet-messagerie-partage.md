# ADR 0013 : Paquet de messagerie partagé entre les services

- Statut : acceptée (COL-15)
- Date : 2026-12-20
- Complète : [ADR 0004, RabbitMQ](0004-rabbitmq.md) et [ADR 0012, outbox](0012-outbox-publication-evenements.md)

## Contexte

catalog-service contient la connexion RabbitMQ, le relais de l'outbox et la stratégie de consommation (file quorum, acquittement manuel, essais, lettres mortes). moderation-service doit appliquer exactement les mêmes règles, et notification-service consommera aussi des événements.

## Décision

Déplacer ce code dans un paquet du monorepo, `@collector/messaging` :

- connexion AMQP, publication confirmée et configuration par variables d'environnement ;
- outbox : entité `OutboxEvent`, `enqueueEvent` et relais ;
- `QueueConsumer`, classe de base des consommateurs, et `parseEnvelope`, validation de l'enveloppe ;
- `declareQueue`, déclaration d'une file et de ses lettres mortes, utilisée à la consommation comme à la publication.

Les files de `PREDECLARED_QUEUES` (`@collector/contracts`), `moderation.articles` et `moderation.price-changes` (COL-17), sont déclarées aussi par les services qui publient, avant leur premier envoi. RabbitMQ écarte un message qu'aucune file ne reçoit : sans cela, un article soumis avant le premier démarrage de moderation-service ne serait jamais contrôlé.

Chaque service garde ce qui lui est propre : ses files, la validation des payloads, son traitement idempotent, et la table `outbox_events` de son schéma, créée par ses migrations (ADR 0006).

## Alternatives écartées

- **Copier le code dans chaque service** : services totalement indépendants, mais environ 600 lignes dupliquées, et des corrections à reporter à la main.
- **Tout mettre dans `@collector/contracts`** : ce paquet resterait dépendant de NestJS et de TypeORM, alors qu'il doit pouvoir être utilisé par l'application web.

## Conséquences

- Une correction de la messagerie profite à tous les services, mais impose de les retester et de les redéployer.
- Les services qui publient connaissent le nom de ces files, écart assumé au découplage de l'ADR 0004 ; leur définition est unique, donc les arguments sont identiques des deux côtés.
- Les images Docker des services doivent copier `packages/messaging` en plus de `packages/contracts`.
