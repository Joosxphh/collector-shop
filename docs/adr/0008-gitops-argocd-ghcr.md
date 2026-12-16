# ADR 0008 : GitOps avec Argo CD et GHCR

- Statut : acceptée
- Date : 2026-12-16

## Contexte

Les déploiements doivent être reproductibles, traçables et réversibles. L'état du cluster doit pouvoir être reconstruit à partir du dépôt.

## Décision

- La CI (GitHub Actions) construit une image par service et la publie sur **GitHub Container Registry (GHCR)**, étiquetée avec le SHA du commit.
- La CI met à jour la référence d'image dans les manifestes Kubernetes versionnés.
- **Argo CD** surveille ces manifestes et synchronise le cluster sur l'état décrit dans Git.

## Alternatives écartées

- **Déploiement poussé par la CI (`kubectl apply`)** : la CI doit détenir des accès au cluster et les dérives manuelles ne sont pas détectées.
- **Flux CD** : approche GitOps équivalente, mais Argo CD offre une interface graphique utile pour les démonstrations.
- **Docker Hub** : limites de téléchargement et gestion des droits séparée du dépôt GitHub.

## Conséquences

- Git devient la source de vérité : un retour arrière se fait par un `git revert`.
- Le cluster tire les changements ; aucun secret d'accès au cluster n'est stocké dans la CI.
- Les secrets applicatifs devront être gérés à part (Sealed Secrets ou équivalent), jamais en clair dans Git.
