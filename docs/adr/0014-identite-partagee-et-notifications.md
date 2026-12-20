# ADR 0014 : Identité partagée entre les services et adresse email des acheteurs

- Statut : acceptée (COL-18)
- Date : 2026-12-20
- Complète : [ADR 0005, Keycloak](0005-keycloak.md), [ADR 0006, un schéma par service](0006-postgresql-schema-par-service.md) et [ADR 0010, Envoy Gateway](0010-envoy-gateway.md)

## Contexte

Envoy Gateway valide le jeton et transmet l'identité par des en-têtes (`x-user-id`, `x-user-roles`). Leur lecture et le contrôle des rôles (`@Roles`, `RolesGuard`) étaient dans catalog-service ; notification-service en a besoin aussi. Il lui faut en plus l'adresse email de l'acheteur, alors qu'un message RabbitMQ n'arrive avec aucun jeton.

## Décision

- Déplacer ce code dans un paquet du monorepo, `@collector/auth`, sur le modèle de `@collector/messaging` (ADR 0013).
- Transmettre le claim `email` du jeton dans l'en-tête `x-user-email`, seulement sur la route de notification-service.
- Enregistrer cette adresse avec les préférences de l'acheteur, à chaque modification de ses abonnements ou de ses préférences.

## Alternatives écartées

- **Copier le code dans notification-service** : deux versions d'un contrôle de sécurité à maintenir.
- **Interroger l'API d'administration de Keycloak à chaque envoi** : donne toujours l'adresse à jour, mais exige un compte de service privilégié et rend l'envoi dépendant de Keycloak.
- **Laisser l'acheteur saisir son adresse** : il faudrait la vérifier, ce que Keycloak fait déjà.

## Conséquences

- L'adresse est une donnée personnelle copiée dans le schéma `notification` : elle doit être prise en compte dans une demande d'effacement.
- Après un changement d'adresse dans Keycloak, l'ancienne est utilisée jusqu'à la prochaine modification des abonnements ou des préférences.
- Les images Docker des services exposés doivent copier `packages/auth`.
