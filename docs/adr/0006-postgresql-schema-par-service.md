# ADR 0006 : PostgreSQL avec un schéma par service

- Statut : acceptée
- Date : 2026-12-16

## Contexte

Chaque microservice doit être propriétaire de ses données (ADR 0001). Multiplier les serveurs de base de données alourdirait fortement l'environnement local et le cluster du POC.

## Décision

Utiliser une seule instance **PostgreSQL 17** et isoler les services par **schéma** :

- un schéma et un utilisateur dédiés par service (`catalog`, `moderation`, `notification`) ;
- chaque utilisateur est propriétaire de son seul schéma et n'a aucun droit sur les autres ;
- une base séparée `keycloak` pour Keycloak ;
- l'initialisation locale est faite par `infra/docker/postgres/init.sql`.

## Alternatives écartées

- **Une instance par service** : isolation maximale, mais coût en ressources et en exploitation trop élevé pour un POC.
- **Une base partagée sans isolation** : tentation de jointures entre domaines et couplage fort par les données.
- **Bases NoSQL (MongoDB)** : les données du catalogue et de la modération sont relationnelles et bénéficient des transactions.

## Conséquences

- L'isolation est garantie par les droits PostgreSQL : un service ne peut pas lire les tables d'un autre.
- Les données partagées transitent par les événements, jamais par des requêtes croisées.
- L'instance unique reste un point de défaillance commun ; chaque service pourra migrer vers sa propre instance sans changer son code, seulement sa chaîne de connexion.
