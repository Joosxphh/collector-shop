# Tests de propriétés (COL-33)

Un test d'exemple vérifie quelques cas choisis à la main. Un test de propriété énonce une règle vraie pour **toutes** les entrées ; [fast-check](https://fast-check.dev) en tire des milliers au hasard et réduit chaque échec au plus petit contre-exemple. Ils portent ici sur les règles de `moderation-service`.

Méthode : les propriétés ont été écrites et lancées sur le code existant, les contre-exemples relevés, puis le code corrigé **sans modifier les propriétés**.

## Règles vérifiées

| Domaine              | Propriété                                                                                                                                                           | Tirages | Résultat initial   |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ------------------ |
| Coordonnées (US-08)  | Un numéro français (01 à 09 ou +33, séparateurs espace, point, tiret ou aucun, mélangés), inséré n'importe où dans une description valide, est toujours rejeté      | 2 000   | **contre-exemple** |
| Coordonnées (US-08)  | Un email inséré n'importe où dans une description valide est toujours rejeté                                                                                        | 2 000   | **contre-exemple** |
| Coordonnées (US-08)  | Une description sans chiffre ni @ n'est jamais rejetée pour ce motif                                                                                                | 2 000   | respectée          |
| Variation (US-09)    | Hausse et baisse du même pourcentage de l'ancien prix donnent la même décision                                                                                      | 2 000   | respectée          |
| Variation (US-09)    | Au plus grand écart (en centimes) qui ne dépasse pas le seuil, pas d'alerte ; un centime de plus, une alerte. Seuils de 1 à 99 %, à la hausse et à la baisse        | 2 000   | respectée          |
| Médiane (US-07)      | Avec moins de 5 articles approuvés dans la catégorie, le contrôle ne s'applique jamais, quel que soit le prix                                                       | 100     | respectée          |
| Médiane (US-07)      | Un article au prix médian de sa catégorie (5 articles ou plus) ne déclenche jamais d'alerte ; la médiane calculée en SQL est aussi comparée à un calcul indépendant | 100     | respectée          |
| Prix anormal (US-07) | Mêmes règles sur la fonction pure `isAbnormalPrice`                                                                                                                 | 2 000   | respectée          |

- Règles pures : [`moderation-rules.properties.spec.ts`](../../apps/moderation-service/src/moderation/moderation-rules.properties.spec.ts).
- Médiane : [`median.properties.integration.spec.ts`](../../apps/moderation-service/test/median.properties.integration.spec.ts). Le seuil de 5 articles et la médiane sont calculés en SQL : ces propriétés passent par `ModerationService` et un PostgreSQL réel.

Les descriptions générées mêlent des mots d'annonce (`1984`, `60`, `m²`…) et du texte Unicode quelconque. Une seule position d'insertion est exclue : **un numéro accolé à un autre chiffre**. C'est alors un nombre plus long (code-barres `3760612345678901`), que les tests d'US-08 demandent de laisser passer.

## Contre-exemples et corrections

Les contre-exemples sont conservés comme tests d'exemple dans [`personal-contact.spec.ts`](../../apps/moderation-service/src/moderation/personal-contact.spec.ts) (« COL-33 contre-exemple »). `⟦…⟧` marque le texte inséré. Les fréquences ont été mesurées sur 150 000 tirages, avant correction.

| N°  | Contre-exemple                                               | Fréquence | Cause                                                                                                          | Correction                                                                                          |
| --- | ------------------------------------------------------------ | --------- | -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| 1   | `⟦010000-0000⟧Affiche…` (réduit), `cm⟦09211453.03⟧`          | 74 019    | Le motif national exigeait le même séparateur entre toutes les paires                                          | Motif supplémentaire `MIXED_NATIONAL_PHONE`, à séparateurs mélangés                                 |
| 2   | `m²⟦07-91-61-10-29⟧`, `m⟦0129001624⟧²`, `m⟦+33 2 39607507⟧²` | 305       | La normalisation NFKC change `²` en `2` : accolé au numéro, il en faisait un nombre plus long                  | Seconde lecture du texte, où les symboles que NFKC change en chiffres sont remplacés par une espace |
| 3   | `⟦Aa@a.a⟧` + `a` + U+0300 (réduit), `⟦-/ds@h.gy⟧` + U+0301   | 78        | NFKC fusionne l'accent combinant avec la dernière lettre du domaine (`gy` devient `gý`), qui n'est plus valide | Accents combinants retirés avant la normalisation                                                   |
| 4   | `A⟦0100000000⟧` + U+0300 + `𝟎` (réduit)                      | —         | Trouvé sur la **première version de la correction** : retirer l'accent collait le numéro au chiffre suivant    | Dans la seconde lecture, l'accent combinant est lui aussi remplacé par une espace                   |

Le n° 4 n'est apparu qu'après 9 873 tirages, lors d'un passage à 500 000 : à 2 000 tirages, la CI aurait échoué par intermittence. Après la correction finale, les trois propriétés de coordonnées ont été vérifiées sur 1 000 000 de tirages chacune, et les autres propriétés pures sur 500 000, sans échec.

### Limite acceptée : dates suivies d'un nombre

Le motif précédent exigeait un séparateur constant pour ne pas confondre une date avec un numéro. Rejeter les séparateurs mélangés a un coût : `06.12.1984 60 x 80 cm` contient `06.12.1984 60`, qui est exactement un numéro à séparateurs mélangés. **Une telle description est désormais rejetée.** La règle ne permet pas de distinguer les deux.

Pour limiter ces faux positifs, le nouveau motif n'accepte ni barre oblique ni saut de ligne : `06/12/1984 60 x 80 cm`, `06.12.1984, 60 x 80 cm` et une date en fin de ligne passent toujours (tests « COL-33 laisse passer »).

## Exécution

Les propriétés tournent avec les autres tests, dans le job `tests` de la CI (`pnpm test:cov`), en une dizaine de secondes, démarrage de PostgreSQL compris.

```bash
cd apps/moderation-service
pnpm exec jest properties
```

La graine est tirée au hasard : chaque exécution explore de nouveaux cas. En cas d'échec, fast-check affiche `seed`, `path` et le contre-exemple réduit :

1. rejouer l'échec en ajoutant `{ seed, path }` aux options de `fc.assert` ;
2. ajouter le contre-exemple aux tests d'exemple et au tableau ci-dessus ;
3. corriger le code, sans modifier la propriété.

fast-check reste en version 4 : la version 5 n'est publiée qu'en modules ES, que la configuration Jest actuelle (CommonJS) ne charge pas.
