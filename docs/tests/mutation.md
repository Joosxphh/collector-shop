# Tests de mutation (COL-32)

La couverture dit quelles lignes sont exécutées par les tests, pas si un test remarquerait qu'elles sont fausses. [StrykerJS](https://stryker-mutator.io) introduit de petits bugs dans le code (les _mutants_ : `>=` devient `>`, une condition disparaît, un appel est supprimé) et relance les tests. Un mutant **tué** fait échouer un test ; un mutant **survivant** est un bug que la suite laisserait passer. Le score est la part de mutants tués.

## Périmètres

Les tests de mutation sont longs : ils ne portent que sur le code où une erreur coûterait cher. La configuration est dans [`stryker.config.mjs`](../../stryker.config.mjs).

| Périmètre    | Code                                                            | Ce qu'une erreur coûterait                                   | Durée[^1] |
| ------------ | --------------------------------------------------------------- | ------------------------------------------------------------ | --------- |
| `auth`       | `packages/auth` : RolesGuard, identité transmise par la gateway | Accès sans le bon rôle, identité falsifiée                   | 16 s      |
| `rules`      | Règles de modération, détection des coordonnées, seuils         | Coordonnées publiées, fraude non détectée                    | 37 s      |
| `moderation` | `moderation.service.ts` : médiane (SQL), décision, alerte       | Décision fausse ou perdue                                    | 15 min 25 |
| `price`      | `price-changes.service.ts` : variation de prix                  | Alerte de fraude absente                                     | 5 min 33  |
| `shops`      | `shops.service.ts` : contrôle de propriété d'une boutique       | Vente au nom d'un autre vendeur                              | 1 min 45  |
| `articles`   | `articles.service.ts` : propriété d'un article, prix            | Prix modifié par un autre vendeur, article non publié révélé | 7 min 26  |

[^1]: Sur le poste de développement, deux processus par périmètre.

Le **seuil est de 85 % par périmètre** (`thresholds.break`), et non sur l'ensemble : un service bien testé ne peut pas masquer un autre qui l'est mal.

## Scores avant et après

| Fichier                     | Avant       | Survivants | Après     | Mutants ignorés |
| --------------------------- | ----------- | ---------- | --------- | --------------- |
| `roles.guard.ts`            | 83,33 %     | 4          | **100 %** |                 |
| `gateway-identity.ts`       | 85,92 %     | 10         | **100 %** | 2               |
| `current-user.decorator.ts` | 0 %         | 1          | **100 %** |                 |
| `roles.decorator.ts`        | 0 %         | 1          | —[^2]     | 1               |
| `moderation-rules.ts`       | 100 %       | 0          | **100 %** |                 |
| `moderation.config.ts`      | 100 %       | 0          | **100 %** |                 |
| `personal-contact.ts`       | 80,28 %     | 14         | **100 %** |                 |
| `moderation.service.ts`     | 86,44 %     | 8          | **100 %** | 1               |
| `price-changes.service.ts`  | **73,08 %** | 7          | **100 %** |                 |
| `shops.service.ts`          | 84,62 %     | 4          | **100 %** |                 |
| `articles.service.ts`       | 89,13 %     | 10         | **100 %** | 2               |

[^2]: Deux mutants : l'un est équivalent, l'autre empêche le chargement des tests. Stryker classe ce dernier en erreur et ne le compte pas.

Un score de 100 % vaut pour les mutants que Stryker sait produire. Il ne mute pas les décorateurs (`@Roles('vendeur')` retiré d'un contrôleur, par exemple) : ce sont les tests d'intégration 401 et 403 de chaque route qui les couvrent.

## Mutants survivants et bugs qu'ils représentaient

Les tests ajoutés partent de la règle métier, pas du code.

| Mutant survivant                                                 | Bug que les tests auraient laissé passer                                                                     | Test ajouté                                                                 |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| `findOneBy(Shop, { id })` → `findOneBy(Shop, {})`                | Après un changement de prix, la réponse affiche la boutique d'un autre vendeur                               | Deux vendeurs, deux boutiques : chaque réponse porte la bonne               |
| `(page - 1) * limit` → `(page - 1) / limit`                      | Dans l'espace vendeur, les pages se recouvrent : des articles deviennent inaccessibles                       | En parcourant les pages, le vendeur voit tous ses articles une fois         |
| `if (isUniqueViolation(error))` → `if (true)`                    | Une panne de base répond « Vous possédez déjà une boutique »                                                 | Une autre erreur est transmise telle quelle                                 |
| `this.outbox.notify()` supprimé, condition inversée (12 mutants) | Décisions et alertes de fraude publiées seulement à la scrutation suivante de l'outbox                       | Le relais est prévenu après une décision ou une alerte, pas pour un doublon |
| Contrôle du format de `x-user-roles` supprimé                    | Des rôles mal formés, qui ne viennent donc pas d'Envoy, sont acceptés                                        | Base64 valide entouré d'un caractère étranger : refusé                      |
| `'x-user-id'` → `''`                                             | Le service ne lit plus l'en-tête de la gateway ; les tests utilisaient la même constante et ne voyaient rien | Module complet par HTTP, noms d'en-têtes écrits en clair                    |
| `@CurrentUser` renvoie `undefined`                               | Le contrôleur ne connaît plus l'utilisateur                                                                  | Même test                                                                   |
| `(?!\d)` → `(?!\D)` dans les motifs de numéros                   | `Tel 06/12/34/56/78 le soir` publié : les exemples s'arrêtaient au dernier chiffre                           | Numéros au milieu d'une phrase                                              |
| `{3}` retiré du motif national                                   | `Achetée le 06/12/84` rejetée comme un numéro de téléphone                                                   | Date courte acceptée                                                        |
| `isAmbiguous` toujours vrai                                      | `05€12€34€56€78€`, une liste de prix, rejetée comme un numéro                                                | Liste de prix acceptée                                                      |
| `'moderation-automatique'` → `''`                                | Décision enregistrée sans auteur                                                                             | Valeur écrite en clair dans les tests d'US-07                               |
| Messages d'erreur vidés (10 mutants)                             | L'application web, qui reprend les messages de l'API, affiche une erreur vide                                | Chaque refus nomme sa raison                                                |

Un survivant a été supprimé avec le code qui le portait : dans `NATIONAL_PHONE`, l'absence de séparateur, l'espace, le point et le tiret faisaient double emploi avec `MIXED_NATIONAL_PHONE`. Le motif ne traite plus que la barre oblique et les blancs. L'ensemble des numéros détectés est inchangé.

`@Roles()` sans aucun rôle laisse passer tout le monde. Un test fixe désormais ce comportement, déjà écrit dans le garde : sur une méthode, il rouvre une route d'un contrôleur protégé. Aucune route ne l'utilise aujourd'hui.

## Mutants ignorés

Un mutant **équivalent** ne change aucun comportement observable : aucun test ne peut le tuer. Ils sont déclarés, avec leur justification, dans [`tests/mutation/equivalent-mutants.mjs`](../../tests/mutation/equivalent-mutants.mjs), et apparaissent comme ignorés dans le rapport.

| Expression                                  | Mutants | Pourquoi                                                                                                                      |
| ------------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `ROLES_KEY = 'roles'`                       | 1       | Clé interne des métadonnées : `@Roles` et RolesGuard utilisent la même constante                                              |
| `raw === undefined` dans `parseRolesHeader` | 2       | Remplacée par `false` : `Buffer.from(undefined)` lève une erreur et le `catch` renvoie `null` aussi. Remplacée par `true`[^3] |
| Alias SQL `'count'`                         | 1       | Sans alias, PostgreSQL nomme déjà `count` le résultat de `COUNT(*)`                                                           |
| `id: 'ASC'` dans deux tris                  | 2       | ASC est l'ordre par défaut de SQL                                                                                             |

[^3]: Ce second mutant n'est pas équivalent, et les tests le tuaient déjà. Stryker ignore une expression entière, pas une seule de ses mutations.

## Exécution

```bash
pnpm test:mutation:rules     # un périmètre (auth et rules : sans Docker)
pnpm test:mutation           # tous, l'un après l'autre (Docker requis)
```

Rapports : `reports/mutation/<périmètre>.html` et `.json`. `MUTATION_CONCURRENCY` règle le nombre de processus (2 par défaut) ; chacun démarre ses propres conteneurs.

- Les règles pures sont testées sans conteneur. Les services le sont avec leurs tests d'intégration : la médiane est en SQL, et le verrou du changement de prix ne se vérifie que sur une vraie base.
- Un mutant s'arrête à son **premier test échoué** ([`fail-fast.environment.mjs`](../../tests/mutation/fail-fast.environment.mjs)), et les tests vont du plus rapide au plus lent ([`unit-first.sequencer.mjs`](../../tests/mutation/unit-first.sequencer.mjs)). Sans cela, chaque test restant attendait son propre échec ; les mutants dépassaient le délai, et Stryker compte un délai dépassé comme un mutant tué. Un score avec beaucoup de _timeouts_ est donc à vérifier.
- La graine des tests de propriétés est fixe ici, pour un score reproductible.

### Étage de nuit

[`.github/workflows/nightly.yml`](../../.github/workflows/nightly.yml) lance les six périmètres en parallèle chaque nuit (02:17 UTC), et à la demande (onglet Actions, « Nuit », _Run workflow_). Les rapports HTML et JSON sont publiés en artefacts `mutation-<périmètre>`, conservés 30 jours, même sous le seuil. Il ne bloque aucune fusion.

Deux jobs sont prévus mais pas encore branchés : `k6` (charge sur la pile locale) et `resilience` (pannes injectées). Ils sont ignorés tant que les variables de dépôt `NIGHTLY_K6` et `NIGHTLY_RESILIENCE` ne valent pas `true`. Activés sans contenu, ils échouent.

### Un mutant survit

1. Ouvrir le rapport HTML et se demander quel bug réel il représente.
2. Écrire le test d'après la règle métier qui l'interdit.
3. S'il est équivalent, et seulement dans ce cas, l'ajouter à `equivalent-mutants.mjs` avec sa justification.
