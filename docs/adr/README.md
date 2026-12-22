# Décisions d'architecture (ADR)

Chaque décision structurante est consignée dans un fichier Markdown numéroté, selon le format : contexte, décision, alternatives écartées, conséquences. Une décision acceptée n'est pas réécrite : si elle change, un nouvel ADR la remplace et l'ancien passe au statut « remplacée ».

| N°   | Décision                                                                                                         | Statut                   |
| ---- | ---------------------------------------------------------------------------------------------------------------- | ------------------------ |
| 0001 | [Architecture microservices](0001-architecture-microservices.md)                                                 | Acceptée                 |
| 0002 | [Monorepo avec pnpm workspaces](0002-monorepo-pnpm.md)                                                           | Acceptée                 |
| 0003 | [TypeScript, NestJS et Next.js](0003-typescript-nestjs-nextjs.md)                                                | Acceptée                 |
| 0004 | [RabbitMQ pour la communication asynchrone](0004-rabbitmq.md)                                                    | Acceptée (COL-30)        |
| 0005 | [Keycloak pour l'identité et l'accès](0005-keycloak.md)                                                          | Acceptée (COL-29)        |
| 0006 | [PostgreSQL avec un schéma par service](0006-postgresql-schema-par-service.md)                                   | Acceptée                 |
| 0007 | [Kubernetes pour l'orchestration](0007-kubernetes.md)                                                            | Acceptée                 |
| 0008 | [GitOps avec Argo CD et GHCR](0008-gitops-argocd-ghcr.md)                                                        | Acceptée                 |
| 0009 | [Prometheus et Grafana pour l'observabilité](0009-prometheus-grafana.md)                                         | Acceptée                 |
| 0010 | [Envoy Gateway (Gateway API) comme point d'entrée du cluster](0010-envoy-gateway.md)                             | Acceptée (COL-29)        |
| 0011 | [Flux Git feature, develop et main](0011-flux-git.md)                                                            | Acceptée                 |
| 0012 | [Pattern outbox pour publier les événements](0012-outbox-publication-evenements.md)                              | Acceptée (COL-14)        |
| 0013 | [Paquet de messagerie partagé entre les services](0013-paquet-messagerie-partage.md)                             | Acceptée (COL-15)        |
| 0014 | [Identité partagée et adresse email des acheteurs](0014-identite-partagee-et-notifications.md)                   | Acceptée (COL-18)        |
| 0015 | [Session de l'application web et attribution du rôle vendeur](0015-session-web-et-role-vendeur.md)               | Acceptée (COL-9, COL-10) |
| 0016 | [Mise à jour des images par pull request, promotion par fusion](0016-mise-a-jour-des-images-par-pull-request.md) | Acceptée (COL-26)        |

## Ajouter un ADR

1. Copier le format d'un ADR existant avec le numéro suivant.
2. Le proposer dans une pull request liée au ticket Jira concerné.
3. Ajouter la ligne correspondante dans le tableau ci-dessus.
