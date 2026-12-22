# ADR 0001 : Architecture microservices

- Statut : acceptée
- Date : 2026-12-16

## Contexte

Collector.shop est une place de marché d'objets de collection entre particuliers. Le POC doit couvrir trois domaines aux rythmes et aux contraintes différents : le catalogue des articles, la modération des annonces (avec détection de fraude) et l'envoi de notifications. Le projet sert aussi de support pédagogique pour démontrer le déploiement, l'observabilité et la résilience d'un système distribué.

## Décision

Découper le système en trois services indépendants, chacun propriétaire de ses données :

- `catalog-service` : articles, prix, publication ;
- `moderation-service` : validation ou rejet des annonces, alertes de fraude ;
- `notification-service` : envoi des courriels et notifications aux utilisateurs.

Une application web `web` sert d'interface. Les services communiquent principalement par événements asynchrones (voir ADR 0004).

## Alternatives écartées

- **Monolithe modulaire** : plus simple à exploiter, mais ne permet pas de démontrer le déploiement indépendant, la mise à l'échelle par service ni l'isolation des pannes, qui font partie des objectifs du projet.
- **Découpage plus fin** (un service par agrégat : utilisateurs, paiements, recherche...) : trop coûteux pour une équipe réduite et un POC ; ces domaines pourront être extraits plus tard.

## Conséquences

- Chaque service peut être développé, testé, déployé et mis à l'échelle séparément.
- La cohérence entre services devient éventuelle et repose sur les événements.
- La complexité opérationnelle augmente : orchestration (ADR 0007), supervision (ADR 0009) et traçabilité des échanges deviennent nécessaires.
