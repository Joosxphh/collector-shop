# ADR 0007 : Kubernetes pour l'orchestration

- Statut : acceptée
- Date : 2026-12-16

## Contexte

Plusieurs services conteneurisés doivent être déployés, redémarrés en cas de panne, mis à l'échelle et exposés de manière uniforme. Le projet doit démontrer des pratiques proches de la production.

## Décision

Déployer les services sur **Kubernetes** :

- un `Deployment` et un `Service` par application, avec sondes `liveness` et `readiness` branchées sur `GET /health` ;
- la configuration passe par des `ConfigMap` et les secrets par des `Secret` ;
- Envoy Gateway, implémentation de la Gateway API, expose l'application web et les API (voir ADR 0010) ;
- en local ou en démonstration, un cluster léger (k3d, kind ou minikube) suffit.

Docker Compose reste utilisé pour l'infrastructure de développement (PostgreSQL, RabbitMQ, Keycloak, Mailpit).

## Alternatives écartées

- **Docker Compose en production** : pas d'autoréparation multi nœuds, pas de mise à l'échelle déclarative ni de déploiement progressif.
- **Docker Swarm** : plus simple, mais écosystème en déclin et peu présent en entreprise.
- **PaaS (Heroku, Render, Cloud Run)** : déploiement rapide, mais masque les notions d'orchestration que le projet doit démontrer.

## Conséquences

- Les manifestes devront être maintenus (Kustomize ou Helm) et versionnés dans le dépôt.
- Chaque service doit être sans état et exposer un point de santé fiable.
- La courbe d'apprentissage est réelle pour l'équipe.
