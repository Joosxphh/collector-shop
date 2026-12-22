# ADR 0011 : Flux Git feature, develop et main

- Statut : acceptée
- Date : 2026-12-16

## Contexte

Plusieurs personnes travaillent en parallèle sur des tickets Jira. Le projet a besoin d'un environnement d'intégration où valider les changements ensemble avant de les livrer, et d'une production qui ne reçoit que du code déjà éprouvé. Avec le déploiement GitOps (ADR 0008), chaque branche longue durée peut correspondre à un environnement.

## Décision

Adopter un flux à trois niveaux :

- **branches de feature** `feat/COL-xx-description` (ou `fix/`, `chore/`), créées depuis `develop`, une par ticket Jira ;
- **`develop`** : branche d'intégration et branche par défaut du dépôt, alimentée uniquement par des pull requests depuis les branches de feature ; elle est déployée sur l'environnement de **staging** ;
- **`main`** : code livré, alimentée uniquement par des pull requests depuis `develop` ; elle est déployée en **production**.

Aucun commit direct sur `develop` ni sur `main`. Les commits suivent Conventional Commits avec la clé Jira en portée.

## Alternatives écartées

- **Trunk-based development** : une seule branche principale et des livraisons très fréquentes ; efficace avec une couverture de tests et des feature flags matures, mais sans étape de staging naturelle pour une équipe qui débute sur le projet.
- **Git Flow complet** : branches `release/*` et `hotfix/*` en plus de `develop` et `main` ; trop lourd pour un POC sans versions publiées ni maintenance parallèle de plusieurs versions.

## Conséquences

- Chaque changement passe par deux revues avant la production : feature vers `develop`, puis `develop` vers `main`.
- Staging reflète toujours `develop` et production toujours `main`, ce qui simplifie la configuration d'Argo CD.
- Une correction urgente suit le même chemin ; si ce délai devient gênant, une branche `hotfix/*` partant de `main` pourra être introduite par un nouvel ADR.
- Les branches de feature doivent rester courtes pour limiter les conflits avec `develop`.
