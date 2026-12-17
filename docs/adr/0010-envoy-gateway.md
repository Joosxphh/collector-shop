# ADR 0010 : Envoy Gateway (Gateway API) comme point d'entrée du cluster

- Statut : acceptée (COL-29)
- Date : 2026-12-16
- Validation : [protocole d'expérimentation COL-29](../experiments/col-29-keycloak-gateway.md)

## Contexte

L'application web et les API des services doivent être exposées hors du cluster Kubernetes (ADR 0007), en HTTPS, avec un routage par chemin ou par hôte. Les requêtes vers les API doivent porter un jeton JWT émis par Keycloak (ADR 0005).

Le contrôleur Ingress NGINX, solution historique pour ce rôle, a été retiré par le projet Kubernetes en mars 2026 : il ne reçoit plus de correctifs de sécurité depuis. Le conserver exposerait le point d'entrée du système à des vulnérabilités connues et non corrigées.

## Décision

Utiliser **Envoy Gateway**, implémentation de la **Gateway API** de Kubernetes, comme unique point d'entrée du cluster :

- une ressource `Gateway` termine le **TLS** ;
- des ressources `HTTPRoute` assurent le **routage** vers `web` et vers chaque service ;
- une `SecurityPolicy` vérifie l'**authentification des JWT** émis par Keycloak (signature via le JWKS du realm, émetteur, audience, expiration) et rejette les requêtes non authentifiées avant qu'elles n'atteignent les services ;
- l'**autorisation** (rôle de l'utilisateur, propriété de la ressource, par exemple un vendeur qui modifie son propre article) reste dans chaque service, qui relit les informations du jeton. Ce découpage applique la **défense en profondeur** : un service ne fait jamais confiance au seul fait qu'une requête lui soit parvenue.

## Alternatives écartées

- **Ingress NGINX** : retiré par Kubernetes en mars 2026 et sans correctifs de sécurité depuis ; l'API Ingress elle-même est figée au profit de la Gateway API.
- **Kong** : passerelle complète, mais plusieurs fonctions utiles (dont certains plugins d'authentification OIDC) sont réservées à l'offre entreprise, et son modèle de configuration s'ajoute à celui de Kubernetes.
- **Traefik** : simple à installer et compatible avec la Gateway API, mais la validation des JWT avancée passe par des middlewares propres à Traefik ou par son offre commerciale, ce qui réduit la portabilité de la configuration.

## Conséquences

- La configuration du point d'entrée repose sur des ressources standard de la Gateway API, portables vers une autre implémentation.
- Les requêtes sans jeton valide sont rejetées au plus tôt, ce qui réduit la surface d'attaque des services.
- Chaque service doit tout de même valider les rôles et la propriété des ressources ; une erreur de configuration de la gateway ne suffit pas à ouvrir l'accès aux données.
- Les CRD de la Gateway API et d'Envoy Gateway doivent être installées et maintenues dans le cluster, et leurs manifestes versionnés (ADR 0008).
- Envoy Gateway devient un composant critique à superviser (ADR 0009).
