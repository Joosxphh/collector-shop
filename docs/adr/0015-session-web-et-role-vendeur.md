# ADR 0015 : Session de l'application web et attribution du rôle vendeur

- Statut : acceptée (COL-9, COL-10)
- Date : 2026-12-20
- Complète : [ADR 0005, Keycloak](0005-keycloak.md), [ADR 0010, Envoy Gateway](0010-envoy-gateway.md) et [ADR 0014, identité partagée](0014-identite-partagee-et-notifications.md)

## Contexte

L'application web doit connecter et inscrire les utilisateurs par Keycloak, puis appeler les API par la gateway avec leur jeton (US-01). Un acheteur doit pouvoir devenir vendeur en acceptant une charte, ce qui ajoute le rôle `vendeur` à son compte Keycloak (US-02).

## Décision

### Session : le serveur web garde les jetons

- Le client Keycloak `web` est public (sans secret) : Authorization Code avec PKCE S256, `state` et `nonce`. L'inscription est le même échange avec `prompt=create`.
- L'échange du code a lieu sur le serveur Next.js. Les jetons sont rangés dans des cookies `httpOnly`, `SameSite=Lax`, `Secure` en https, chiffrés (JWE `dir` + A256GCM, clé dérivée de `SESSION_SECRET`), un cookie par jeton à cause de la limite de 4 Ko.
- Les pages et les actions serveur appellent la gateway avec `Authorization: Bearer`. Le navigateur ne voit jamais un jeton.
- `proxy.ts` renouvelle le jeton d'accès avant son expiration et pose une politique de sécurité du contenu avec un nonce par requête.
- Déconnexion : cookies effacés puis fin de la session Keycloak (`end_session`, `id_token_hint`).
- Textes de l'interface dans `apps/web/messages/fr/*.json`, par domaine, lus par un petit traducteur typé (clés vérifiées par TypeScript, pluriels par `Intl.PluralRules`).

### Rôle vendeur : endpoint dans catalog-service

- `POST /sellers/me` (rôle `acheteur`), corps `{ charterVersion }`. L'acceptation est enregistrée (table `catalog.seller_charters`) avant l'appel à Keycloak : un nouvel essai après une panne ne change pas la date d'acceptation.
- catalog-service obtient un jeton du client confidentiel `catalog-service` (client credentials, portée `kc-admin-api`) et appelle `POST /admin/realms/collector/users/{id}/role-mappings/realm`.
- Ce compte de service n'a qu'un droit, par les permissions fines d'administration (v2) du realm : attribuer le rôle `vendeur`. Il ne peut lire ni un utilisateur ni un rôle ; l'identifiant du rôle est donc fixé dans le realm (`KEYCLOAK_SELLER_ROLE_ID`).
- Le compte reste le même (même `sub`) : l'historique d'acheteur est conservé. L'application web renouvelle aussitôt le jeton pour que le nouveau rôle soit pris en compte.

Choix de catalog-service plutôt qu'un module dédié : devenir vendeur relève du catalogue (boutiques, articles), le service est déjà exposé par la route protégée `/api/catalog` de la gateway (aucune route ni politique nouvelle), et un service de plus ne porterait qu'un endpoint.

## Alternatives écartées

- **Jetons dans le navigateur** (client SPA) : exposés à tout script injecté ; il faudrait aussi CORS sur la gateway.
- **Client `web` confidentiel** : le secret n'apporte rien de plus que PKCE à un serveur qui échange le code lui-même, et il faudrait le distribuer.
- **next-intl** : utile pour plusieurs langues et le routage par langue ; pour une seule langue, des fichiers JSON et un traducteur typé suffisent, sans dépendance. La structure des fichiers permet d'en ajouter une autre.
- **Module ou service dédié aux comptes** : un déploiement, une route et une politique de plus pour un endpoint.
- **Compte de service avec le rôle `manage-users`** : il pourrait modifier n'importe quel compte, mot de passe compris, ou s'attribuer le rôle `admin`.

## Conséquences

- catalog-service détient un secret Keycloak (`KEYCLOAK_CATALOG_CLIENT_SECRET`), à fournir par un secret Kubernetes dans le labo et en production ; s'il fuit, il ne permet que d'attribuer le rôle `vendeur`.
- Le realm doit être réimporté sur un environnement existant (voir le README).
- Une session dure au plus 10 heures (durée des cookies) ; la session Keycloak reste la référence.
- Une gateway locale (Envoy, `infra/envoy/envoy.yaml`) reproduit le contrat de la Gateway du labo pour le développement et les tests de bout en bout.
