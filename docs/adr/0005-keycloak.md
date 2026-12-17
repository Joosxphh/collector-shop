# ADR 0005 : Keycloak pour l'identité et l'accès

- Statut : acceptée (COL-29)
- Date : 2026-12-16
- Validation : [protocole d'expérimentation COL-29](../experiments/col-29-keycloak-gateway.md)

## Contexte

Collector.shop distingue au moins trois profils (acheteur, vendeur, modérateur). L'authentification doit être sûre, standard et partagée entre l'application web et les services, sans que chaque service gère des mots de passe.

## Décision

Déléguer l'identité à **Keycloak 26** via **OpenID Connect** :

- un realm dédié au projet, avec un client public pour `web` et des rôles applicatifs ;
- Keycloak authentifie les utilisateurs et **émet** les jetons JWT ;
- Envoy Gateway **authentifie** ces jetons à l'entrée du cluster (signature, émetteur, audience, expiration), voir ADR 0010 ;
- chaque service gère l'**autorisation** à partir des informations du jeton : rôle de l'utilisateur et propriété des données ;
- en local, Keycloak tourne en mode `start-dev` et persiste sa configuration dans la base PostgreSQL `keycloak`.

## Alternatives écartées

- **Authentification maison (JWT signé par un service)** : réinvente la gestion des mots de passe, de la réinitialisation et de la sécurité, avec un risque élevé d'erreur.
- **Auth0, Okta, Cognito** : services gérés efficaces, mais payants au-delà d'un quota, dépendants d'un tiers et non déployables dans notre cluster.
- **Authentik ou Zitadel** : alternatives open source crédibles, mais communauté et documentation moins fournies que Keycloak.

## Conséquences

- Les services restent sans état côté authentification et ne stockent aucun mot de passe.
- La vérification des jetons est centralisée dans la gateway, mais les règles d'autorisation restent dans le code de chaque service, au plus près des données.
- La configuration du realm devra être exportée et versionnée pour être reproductible.
- Keycloak ajoute un composant à superviser et un temps de démarrage non négligeable.
