# Tests de contrat des événements (COL-34)

Les services ne s'appellent pas : ils échangent des messages RabbitMQ. Si un producteur renomme un champ, ses propres tests peuvent rester verts alors que le consommateur écarte ensuite chaque message vers sa file de lettres mortes. Un test de contrat relie les deux sans démarrer ni broker, ni base, ni l'autre service. L'outil est [Pact](https://docs.pact.io) (`@pact-foundation/pact`, contrats de messages, spécification V3).

## Principe

1. **Côté consommateur**, un test décrit le message dont le service a besoin, le fait traiter par son vrai consommateur (`process()` : lecture, validation, appel du service), puis écrit le contrat dans [`pacts/`](../../pacts).
2. **Côté producteur**, un test rejoue chaque contrat contre la vraie méthode métier (`ArticlesService.submit`, `ModerationService.review`…), exécutée sur une base simulée. Le message vérifié est l'enveloppe insérée dans l'outbox, que le relais publie sans la modifier.

| Événement                 | Producteur (méthode)                                                             | Consommateurs                            |
| ------------------------- | -------------------------------------------------------------------------------- | ---------------------------------------- |
| `article.submitted`       | catalog-service (`ArticlesService.submit`)                                       | moderation-service                       |
| `article.price_changed`   | catalog-service (`ArticlesService.changePrice`)                                  | moderation-service, notification-service |
| `article.published`       | catalog-service (`ModerationResultsService.apply`)                               | notification-service                     |
| `article.approved`        | moderation-service (`ModerationService.review`)                                  | catalog-service                          |
| `article.rejected`        | moderation-service (`ModerationService.review`)                                  | catalog-service                          |
| `article.review_required` | moderation-service (`ModerationService.review`)                                  | catalog-service                          |
| `fraud.alert`             | moderation-service (`ModerationService.review` et `PriceChangesService.analyse`) | **aucun à ce jour** : contrat provisoire |

### `fraud.alert` : contrat provisoire

Aucun service ne consomme `fraud.alert` : il n'existe donc pas de « champs vraiment utilisés ». Le contrat est écrit au nom de `fraud-alert-futur-consommateur`, d'après les champs annoncés dans le [README](../../README.md). Il protège le format publié, mais ne prouve pas qu'un service sait le lire. Il est à remplacer par le test du vrai consommateur dès que celui-ci existe.

### Ce que contient un contrat

- Les champs que le consommateur **exige** : sans l'un d'eux, il écarte le message. `title` de `article.price_changed` y figure pour moderation-service, car la validation commune le contrôle, même si l'analyse de fraude ne s'en sert pas.
- Des **types et des formats** (chaîne, entier, UUID, date, liste d'au moins un élément), pas des valeurs : celles des fichiers ne sont que des exemples.
- Trois constantes comparées telles quelles, parce que le consommateur refuse toute autre valeur : `type`, `version` et `currency`.
- Pas `correlationId`, facultatif. Un producteur peut ajouter des champs sans casser de contrat.

## Lancer les tests

```bash
pnpm test:contract            # consommateurs (régénère pacts/), puis producteurs
pnpm test:contract:consumer
pnpm test:contract:provider   # contrats du dépôt, sans les régénérer
```

Moins de dix secondes en local, sans Docker. Les tests (`apps/*/test/contract/*.contract.ts`) ont leur propre configuration Jest, [`tests/contract/jest.config.mjs`](../../tests/contract/jest.config.mjs) : `pnpm test` ne les lance pas.

En CI, le job `contracts` de [`ci.yml`](../../.github/workflows/ci.yml) s'exécute à chaque pull request : il vérifie les producteurs contre les contrats du dépôt, régénère les contrats, puis échoue si `pacts/` n'est pas à jour. Une évolution de contrat est donc toujours visible dans le diff de la pull request.

**Faire évoluer un événement** : ajouter le nouveau champ au producteur, faire passer les consommateurs au nouveau champ, puis retirer l'ancien. Le contrat empêche de sauter la deuxième étape.

## Démonstration : `reasons` renommé en `reason`

Essai du 30 décembre 2026, sur une branche jetable supprimée ensuite. Seul le producteur d'`article.rejected` est modifié :

```diff
         createEvent(
           EventTypes.ARTICLE_REJECTED,
           SERVICE_NAME,
-          { articleId, moderatorId, reasons: verdict.reasons },
+          { articleId, moderatorId, reason: verdict.reasons } as never,
           options,
         ),
       ];
```

Le `as never` est nécessaire à l'essai. Sans lui, la compilation échoue déjà (`TS2561: … 'reason' does not exist in type 'ArticleRejectedPayload'`), car les deux services partagent `@collector/contracts` dans le même dépôt. Il simule ce que le compilateur ne voit pas : une conversion de type, un service dans un autre dépôt ou un autre langage, ou deux versions déployées en même temps.

| Suite                                                         | Résultat                         |
| ------------------------------------------------------------- | -------------------------------- |
| Types de moderation-service (`typecheck`)                     | réussi (avec `as never`)         |
| **Tests unitaires du producteur** (`test:unit`)               | **réussis, 96 sur 96**           |
| Tests de catalog-service, le consommateur                     | réussis, 178 sur 178             |
| **Tests de contrat du producteur** (`test:contract:provider`) | **échec sur `article.rejected`** |
| Tests d'intégration du producteur (PostgreSQL et RabbitMQ)    | échec, 5 sur 28                  |

Sans conteneur, seul le test de contrat voit l'erreur. Deux précisions :

- aucun test unitaire de moderation-service n'exécute `ModerationService`, d'où leur réussite ;
- les tests d'intégration la voient aussi, car `us-07` compare le payload exact et `moderation-journey` démarre les deux services ensemble. Ce dernier suppose de réunir les deux services dans un même test, avec Docker. Le contrat répond en quelques secondes et nomme le consommateur touché, le message et le champ.

Sortie du test de contrat :

```text
Verifying a pact between catalog-service and moderation-service

  article.approved (0s loading, 172ms verification)
    generates a message which
      includes metadata
        "contentType" with value "application/json" (OK)
      has a matching body (OK)

  article.rejected (0s loading, 60ms verification)
    generates a message which
      includes metadata
        "contentType" with value "application/json" (OK)
      has a matching body (FAILED)

  article.review_required (0s loading, 35ms verification)
    generates a message which
      includes metadata
        "contentType" with value "application/json" (OK)
      has a matching body (OK)


Verifying a pact between fraud-alert-futur-consommateur and moderation-service

  fraud.alert (prix anormal) (0s loading, 38ms verification)
    generates a message which
      includes metadata
        "contentType" with value "application/json" (OK)
      has a matching body (OK)

  fraud.alert (variation de prix) (0s loading, 28ms verification)
    generates a message which
      includes metadata
        "contentType" with value "application/json" (OK)
      has a matching body (OK)


Failures:

1) Verifying a pact between catalog-service and moderation-service - article.rejected
    1.1) has a matching body
           $.payload -> Actual map is missing the following keys: reasons


There were 1 pact failures

FAIL moderation-service apps/moderation-service/test/contract/provider.contract.ts
Test Suites: 1 failed, 1 passed, 2 total
Tests:       1 failed, 1 passed, 2 total
```

En production, l'effet aurait été silencieux pour le vendeur : l'article reste `SOUMIS`, et chaque rejet finit dans `catalog.moderation-results.dlq`. Le consommateur l'a journalisé pendant les tests d'intégration :

```text
ERROR [ModerationResultsConsumer] Message f452f0f3-… écarté vers catalog.moderation-results.dlq : payload.reasons doit contenir au moins un motif
```

## Pourquoi pas de Pact Broker

Tout est dans un même dépôt : la pull request qui change un contrat contient aussi le producteur, et les fichiers de `pacts/` suffisent. Un serveur de plus à héberger et à sécuriser n'apporterait presque rien au POC.

Un [Pact Broker](https://docs.pact.io/pact_broker) stocke les contrats et les résultats de vérification par version de service. Il apporterait :

- **des dépôts séparés** : le consommateur publie son contrat, et un webhook lance la vérification chez le producteur ;
- **l'historique** : quelle version de chaque service respecte quel contrat, et le graphe des dépendances ;
- **la connaissance des environnements** : quelle version tourne en staging et en production ;
- **`can-i-deploy`** : avant un déploiement, cette commande répond oui ou non selon que la version à déployer est compatible avec celles **déjà en place** dans l'environnement visé.

```bash
pact-broker can-i-deploy --pacticipant moderation-service --version "$GIT_SHA" --to-environment production
```

C'est la limite de la solution actuelle : la CI vérifie que les services sont compatibles **au même commit**. Elle ne couvre pas un déploiement progressif où l'ancien catalog-service reçoit les messages du nouveau moderation-service, ni un retour arrière d'un seul service, ni les messages déjà en file. Les quatre images portent aujourd'hui la même étiquette ([ADR 0016](../adr/0016-mise-a-jour-des-images-par-pull-request.md)), ce qui réduit ce risque sans le supprimer. Le Broker deviendra utile si les services sont déployés séparément ou changent de dépôt.
