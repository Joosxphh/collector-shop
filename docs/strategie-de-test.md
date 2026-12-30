# Stratégie et plan de test

Collector.shop, ticket COL-31. Trame ISO/IEC/IEEE 29119-3, vocabulaire ISTQB. Mesures relevées au 30 décembre 2026 ; chaque résultat vient d'une exécution réelle, détaillée dans le document lié.

# Partie 1. Stratégie de test

## 1. Contexte, périmètre, contraintes

Collector.shop met en relation des particuliers qui vendent et achètent des objets de collection. Le POC réunit trois services NestJS (catalogue, modération, notifications) reliés par RabbitMQ, une application web Next.js, Keycloak et une gateway Envoy.

- **Périmètre** : les parcours US-01 à US-12, les événements entre services, le contrôle d'accès et le comportement sous charge ou en panne. Les exclusions sont en section 10.
- **Contraintes** :
  - une petite équipe : les tests doivent être automatiques et leurs échecs lisibles ;
  - un retour en moins de 5 minutes sur une pull request (PR), sinon on cesse de l'attendre ;
  - un cluster EKS de l'AWS Academy, temporaire et facturé à l'heure : aucun contrôle automatique ne peut en dépendre ;
  - aucune donnée personnelle réelle dans les tests.

## 2. Risques

Probabilité (P) et impact (I) sont cotés de 1 à 4, **avant** l'effet des tests. Criticité = P × I : critique à partir de 12, élevée de 8 à 9, modérée en dessous.

| Risque                                      | Caractéristique ISO 25010 | P   | I   | Criticité | Pourquoi cette cote                                                            |
| ------------------------------------------- | ------------------------- | --- | --- | --------- | ------------------------------------------------------------------------------ |
| **R1** Coordonnées dans une annonce         | Sécurité                  | 4   | 3   | **12**    | Les vendeurs y ont intérêt, les écritures d'un numéro sont innombrables        |
| **R2** Événement perdu entre services       | Fiabilité                 | 3   | 4   | **12**    | Un broker redémarre ; l'article resterait bloqué sans que personne le voie     |
| **R8** Dépendance lente ou muette           | Fiabilité                 | 3   | 4   | **12**    | Avant correction, l'API ne répondait plus du tout                              |
| **R6** Alerte de fraude ratée ou à tort     | Adéquation fonctionnelle  | 3   | 3   | 9         | Calculs de seuil et de médiane, sensibles à un cas limite                      |
| **R7** Effondrement sous charge             | Performance               | 3   | 3   | 9         | Rendu serveur coûteux ; p95 de 373 ms déjà mesuré sur 2 nœuds                  |
| **R9** Parcours web cassé ou inaccessible   | Capacité d'interaction    | 3   | 3   | 9         | L'interface change souvent et dépend de tous les services                      |
| **R3** Événement traité deux fois           | Fiabilité                 | 4   | 2   | 8         | Certain à terme : RabbitMQ livre au moins une fois                             |
| **R4** Contrat d'événement cassé            | Compatibilité             | 2   | 4   | 8         | Types partagés, mais effet silencieux : les messages partent en lettres mortes |
| **R5** Contournement d'autorisation         | Sécurité                  | 2   | 4   | 8         | Contrôles à deux niveaux (gateway, service), conséquences graves               |
| **R10** Régression des en-têtes de sécurité | Sécurité                  | 2   | 2   | 4         | Une ligne de configuration suffit ; défense en profondeur                      |

| Probabilité \ Impact | 1 Faible | 2 Moyen | 3 Fort     | 4 Très fort |
| -------------------- | -------- | ------- | ---------- | ----------- |
| **4 Quasi certain**  |          | R3      | **R1**     |             |
| **3 Probable**       |          |         | R6, R7, R9 | **R2, R8**  |
| **2 Possible**       |          | R10     |            | R4, R5      |
| **1 Rare**           |          |         |            |             |

## 3. Forme : honeycomb

Dans des microservices, les défauts se logent surtout **entre** les composants : requête SQL, verrou, acquittement d'un message, règle de la gateway. Une pyramide classique les simulerait, donc ne les verrait pas. La forme retenue est le honeycomb : l'essentiel de l'effort va aux **tests d'intégration d'un service avec sa vraie base et son vrai broker**, encadrés par peu de tests de bout en bout et par des tests unitaires là où la logique est dense.

| Tests exécutés à chaque PR                     | Nombre | Durée locale cumulée |
| ---------------------------------------------- | ------ | -------------------- |
| Unitaires, services et messagerie              | 279    | 18 s                 |
| **Intégration, services et messagerie**        | 142    | **174 s**            |
| Unitaires, application web et paquets partagés | 184    | non cumulée          |
| Contrat                                        | 11     | moins de 10 s        |
| Bout en bout                                   | 9      | 17 s, en CI          |

En **nombre**, les tests unitaires dominent : un cas limite de plus ne coûte presque rien. Le honeycomb se lit dans l'effort, puisque l'intégration occupe 91 % du temps des services, et dans ce qui apporte la preuve : R2, R3 et R5 ne se démontrent pas avec des tests unitaires.

## 4. Types et niveaux de test

Les niveaux sont ceux de l'ISTQB. Les mainteneurs sont des rôles : sur le POC, une même personne peut en tenir plusieurs. Règle commune : qui casse un test le répare dans la même PR.

| Niveau                    | Type                       | Quoi                                                            | Outil                                                                                                                   | Mainteneur                   | Risques        |
| ------------------------- | -------------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ---------------------------- | -------------- |
| Composant                 | Fonctionnel                | Règles métier, gardes de rôles, actions et pages web            | Jest, Vitest                                                                                                            | Auteur du code               | R1, R5, R6, R9 |
| Composant et intégration  | Fonctionnel (propriétés)   | Règles vraies pour toute entrée, contre-exemple réduit          | fast-check ([détail](tests/proprietes.md))                                                                              | Développeur modération       | R1, R6         |
| Composant et intégration  | Boîte blanche              | Les tests remarquent-ils un bug introduit exprès ?              | StrykerJS ([détail](tests/mutation.md))                                                                                 | Développeur du service       | R1, R5, R6     |
| Intégration de composants | Fonctionnel                | API, SQL, outbox, consommateurs, 401 et 403                     | Jest, supertest, Testcontainers                                                                                         | Développeur du service       | R2, R3, R5, R6 |
| Intégration de systèmes   | Compatibilité              | Format des sept événements                                      | Pact ([détail](tests/contrats.md))                                                                                      | Consommateur de l'événement  | R4             |
| Intégration de systèmes   | Fiabilité                  | PostgreSQL, RabbitMQ et SMTP coupés, lents ou muets             | Toxiproxy ([détail](tests/resilience.md))                                                                               | Développeur du service       | R2, R3, R8     |
| Système                   | Fonctionnel, accessibilité | Neuf parcours dans Chrome, règles WCAG 2.1 A et AA              | Playwright, axe                                                                                                         | Développeur web              | R9             |
| Système                   | Sécurité                   | En-têtes et alertes passives (CI) ; API authentifiées (staging) | OWASP ZAP ([détail](security/zap.md))                                                                                   | Référent sécurité            | R5, R10        |
| Système                   | Performance                | Catalogue, montée à 100 utilisateurs                            | k6 ([détail](observabilite.md))                                                                                         | Référent exploitation        | R7             |
| Système                   | Sécurité, fiabilité        | Jetons forgés, réseau ; perte d'un nœud RabbitMQ                | Scripts du labo ([COL-29](experiments/col-29-keycloak-gateway.md), [COL-30](experiments/col-30-rabbitmq-kubernetes.md)) | Référent exploitation        | R2, R3, R5     |
| Acceptation               | Fonctionnel                | Critères « Étant donné, Quand, Alors » des user stories         | Jest (`us-*`) et Playwright                                                                                             | Product owner et développeur | R5, R6, R9     |

## 5. Doublures et environnements

**Règle** : une doublure ne remplace jamais ce que le test doit prouver.

| Dépendance    | Tests unitaires et de contrat              | Tests d'intégration                                                      | Bout en bout         |
| ------------- | ------------------------------------------ | ------------------------------------------------------------------------ | -------------------- |
| PostgreSQL 17 | Faux (_fake_) gestionnaire de transactions | Réel, conteneur jetable                                                  | Réel                 |
| RabbitMQ 4    | Absent : le message est lu dans l'outbox   | Réel                                                                     | Réel                 |
| Keycloak 26.8 | Bouchon (_stub_) des réponses HTTP         | Réel pour US-02 ; ailleurs, en-têtes de la gateway simulés               | Réel, realm du dépôt |
| SMTP          | Bouchon                                    | Mailpit, vrai serveur SMTP de test                                       | Mailpit              |
| Autre service | Contrat Pact                               | Message publié par le test ; parcours à deux services pour la modération | Réel                 |

| Environnement  | Contenu                                              | Usage                                                                       |
| -------------- | ---------------------------------------------------- | --------------------------------------------------------------------------- |
| Poste et CI    | Testcontainers ; pile docker compose `collector-e2e` | Tous les tests automatiques                                                 |
| Labo k3d       | Chart Helm, gateway, RabbitMQ à 3 nœuds              | Autorisation de bout en bout, perte de nœud                                 |
| Staging EKS    | Branche `develop`, déployée par Argo CD              | Charge et ZAP avec le vrai réseau, avant livraison                          |
| Production EKS | Branche `main`, mêmes images que staging             | Vérification après livraison, supervision ; aucun test qui écrit en continu |

## 6. Données de test

- **Synthétiques seulement** : aucune copie de production, domaines `.test`, comptes `acheteur`, `vendeur` et `admin` du realm de développement. Leurs mots de passe sont publics et ne servent nulle part ailleurs.
- **Isolées** : chaque suite d'intégration a sa base et se vide entre deux tests ; chaque test construit son jeu de données par `Seed`. Les parcours créent un compte et une catégorie propres à l'exécution.
- **Générées** pour les propriétés : graine aléatoire en CI pour explorer, affichée en cas d'échec pour rejouer ; graine fixe pour les tests de mutation, dont le score doit être reproductible. Tout contre-exemple devient un test permanent.
- **Limite** : les scans et contrôles lancés sur staging y laissent des données (boutiques `ZAP…`). L'environnement est recréé plutôt que nettoyé.

## 7. Outillage

Notes de 1 à 5, multipliées par le poids du critère. Elles traduisent notre contexte (équipe TypeScript, GitHub Actions), pas la valeur générale des outils.

| Charge (R7)                                     | Poids | k6     | JMeter |
| ----------------------------------------------- | ----- | ------ | ------ |
| Scénario en code, relu dans une PR              | 3     | 5      | 2      |
| Seuils qui font échouer le pipeline             | 3     | 5      | 3      |
| Légèreté (conteneur en CI, Job dans le cluster) | 2     | 5      | 3      |
| Prise en main par une équipe TypeScript         | 2     | 5      | 2      |
| Rapports et interface graphique                 | 1     | 3      | 4      |
| Protocoles autres que HTTP                      | 1     | 2      | 5      |
| **Total sur 60**                                |       | **55** | 34     |

| Compatibilité des événements (R4)               | Poids | Pact   | Bout en bout |
| ----------------------------------------------- | ----- | ------ | ------------ |
| Détecte un champ renommé                        | 3     | 5      | 4            |
| Rapidité du retour                              | 3     | 5      | 2            |
| Désigne le consommateur et le champ             | 2     | 5      | 2            |
| Stable, sans infrastructure                     | 2     | 5      | 2            |
| Prouve le parcours réel (files, gateway, écran) | 2     | 1      | 5            |
| Coût de maintenance                             | 1     | 3      | 2            |
| **Total sur 65**                                |       | **55** | 38           |

**Décisions.** k6 pour la charge ; JMeter redeviendrait pertinent pour charger directement RabbitMQ ou une base. Pact pour R4, **en complément** des parcours de bout en bout : la note de 1 rappelle qu'un contrat ne prouve pas qu'un parcours fonctionne. Lors de la [démonstration](tests/contrats.md), un champ renommé a laissé passer les 96 tests unitaires du producteur et fait échouer le contrat, champ nommé, en quelques secondes. Sept événements suffisent à un dossier `pacts/` versionné : pas de Pact Broker.

## 8. CI/CD

```mermaid
flowchart TB
  subgraph PR["À chaque PR : 3 min 50"]
    q["Qualité<br/>40 s"] --> b["Build<br/>41 s"]
    q --> e["Bout en bout, ZAP<br/>2 min 22"]
    t["Tests<br/>2 min 53"] --> s["SonarCloud<br/>58 s"]
    c["Contrats Pact<br/>30 s"]
    x["Sécurité<br/>3 min 07"]
  end
  subgraph N["Chaque nuit, sur develop : 6 min 51"]
    m["Mutation, 6 jobs<br/>28 s à 5 min 07"]
    r["Résilience<br/>3 min 07"]
    k["Charge k6<br/>6 min 47"]
  end
  subgraph L["Avant mise en production, sur staging : manuel"]
    z["ZAP<br/>8 min"]
    l["Charge k6<br/>5 min"]
    a["test-auth.sh<br/>non chronométré"]
  end
  PR -- "fusion, puis images : 2 min 48" --> N
  N -- "nuit verte" --> L
  L -- "PR vers main : mêmes contrôles qu'une PR" --> P(["Production"])
```

Durées de PR et d'images : médianes des six dernières CI réussies et des cinq dernières publications depuis `develop`. Durées de nuit : [dernière exécution](https://github.com/Joosxphh/collector-shop/actions/runs/52730273086). Les jobs d'un étage tournent en parallèle.

| Étage                    | Ce qui bloque                                                                                          |
| ------------------------ | ------------------------------------------------------------------------------------------------------ |
| PR                       | **Tout** : les huit vérifications sont obligatoires sur `develop` et `main`, administrateurs compris   |
| Publication des images   | Une vulnérabilité `CRITICAL` : l'image n'atteint pas le registre                                       |
| Nuit                     | Rien automatiquement. Une nuit rouge est à traiter avant toute livraison (critère de sortie, partie 2) |
| Avant mise en production | Décision humaine, sur les critères de sortie. Aucun verrou technique : le staging n'est pas permanent  |

ESLint, TypeScript, SonarCloud, Gitleaks et Trivy sont des contrôles statiques, pas des tests : ils bloquent une PR mais ne figurent pas dans la traçabilité. Détails dans [`ci.md`](ci.md).

## 9. Indicateurs

**La couverture n'est pas une cible.** Elle montre le code jamais exécuté, pas la qualité des tests. Preuve dans ce projet : `price-changes.service.ts` avait des tests, mais un score de mutation de 73 % ; sept bugs introduits exprès y passaient inaperçus. L'indicateur suivi est donc le **score de mutation** du code critique.

| Indicateur                                  | Seuil                 | Mesure au 30 décembre 2026                                               |
| ------------------------------------------- | --------------------- | ------------------------------------------------------------------------ |
| **Score de mutation**, par périmètre        | 85 %, sinon échec     | **100 %** sur les six (449 mutants tués)                                 |
| Risques critiques couverts par un test vert | 100 %                 | 3 sur 3                                                                  |
| Durée d'une PR                              | moins de 5 min        | 3 min 50                                                                 |
| Latence p95 et erreurs, 100 utilisateurs    | < 300 ms et < 1 %     | 87 ms (CI), 113 ms (staging), 0 % d'erreurs                              |
| Échecs intermittents de la CI               | à faire baisser       | **3 exécutions sur les 18 dernières** (voir partie 2, anomalies A1 à A3) |
| Couverture (information)                    | pas d'objectif global | 94,4 % ; la quality gate SonarCloud contrôle seulement le nouveau code   |

### Traçabilité

| Risque  | Test retenu                                                       | Niveau                 | Étage           | Résultat mesuré                                                                                         |
| ------- | ----------------------------------------------------------------- | ---------------------- | --------------- | ------------------------------------------------------------------------------------------------------- |
| **R1**  | Propriétés : un numéro ou un email inséré n'importe où est rejeté | Composant              | PR              | 4 contre-exemples trouvés et corrigés, puis 1 000 000 de tirages par propriété sans échec               |
| **R1**  | Mutation de `personal-contact.ts`                                 | Composant              | Nuit            | 80 % → 100 %                                                                                            |
| **R2**  | RabbitMQ coupé pendant une soumission                             | Intégration systèmes   | Nuit            | 201 en 36 ms ; tout est publié 0,6 s après le retour, aucun événement perdu                             |
| **R2**  | Perte d'un nœud RabbitMQ (`02-node-failure.sh`)                   | Système                | Manuel (labo)   | 7 exécutions, 1 400 articles soumis, 1 400 publiés                                                      |
| **R3**  | Messages livrés deux fois (`us-*`, `05-duplicate.sh`)             | Intégration, système   | PR, labo        | Un seul effet ; doublons réels observés et ignorés dans 3 pannes de nœud sur 7                          |
| **R3**  | RabbitMQ lent (2 s) avec doublons                                 | Intégration systèmes   | Nuit            | Aucun doublon ; 5 notifications en 2,4 s                                                                |
| **R4**  | Contrats Pact des sept événements                                 | Intégration systèmes   | PR              | 11 tests sur 11 en 30 s ; le champ renommé est détecté                                                  |
| **R5**  | 401 et 403 des routes protégées                                   | Intégration            | PR              | Tous verts                                                                                              |
| **R5**  | Mutation des gardes et contrôles de propriété                     | Composant, intégration | Nuit            | 100 % (`auth`, `shops`, `articles`)                                                                     |
| **R5**  | `test-auth.sh` : jetons altérés, en-têtes forgés, accès direct    | Système                | Avant livraison | 19 sur 19 en staging et en production                                                                   |
| **R5**  | ZAP actif sur les API authentifiées                               | Système                | Avant livraison | 1 alerte High, faux positif démontré                                                                    |
| **R6**  | Propriétés des seuils et de la médiane ; scénarios US-07 et US-09 | Composant, intégration | PR              | Toutes respectées, jusqu'à 500 000 tirages pour les règles pures                                        |
| **R6**  | Mutation de la modération et des prix                             | Intégration            | Nuit            | 86 % et 73 % → 100 %                                                                                    |
| **R7**  | k6, montée à 100 utilisateurs                                     | Système                | Nuit            | p95 de 87 ms, 0 % d'erreurs                                                                             |
| **R7**  | Même scénario sur EKS, passage à l'échelle compris                | Système                | Avant livraison | p95 de 113 ms dans le cluster, 214 ms depuis la France ; 2 → 5 pods en 1 min 45                         |
| **R8**  | PostgreSQL lent ou muet                                           | Intégration systèmes   | Nuit            | 503 en 4,0 s (aucune réponse en 12 s avant) ; sonde en échec en 1,0 s                                   |
| **R8**  | SMTP coupé ou muet                                                | Intégration systèmes   | Nuit            | 15 notifications enregistrées en 1,3 s au plus, 15 emails envoyés au retour                             |
| **R9**  | Neuf parcours Playwright, dont clavier                            | Système                | PR              | 9 sur 9 en 17 s                                                                                         |
| **R9**  | Règles WCAG 2.1 A et AA (axe), dans les parcours                  | Système                | PR              | Aucune violation détectée                                                                               |
| **R10** | ZAP baseline ; tests unitaires des en-têtes et de la CSP          | Système, composant     | PR              | 0 règle en échec, 63 réussies, 0 alerte High ; types d'alertes Low de 8 à 3 après correction en staging |

## 10. Ce qu'on ne teste pas, et pourquoi

| Exclusion                                                  | Pourquoi                                                                     | Conséquence acceptée                                             |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Keycloak, Envoy, RabbitMQ et PostgreSQL eux-mêmes          | Produits éprouvés ; nous testons notre configuration                         | Un défaut du produit serait découvert à l'usage                  |
| Keycloak ou gateway en panne                               | Hors des quatre pannes retenues pour COL-35                                  | Comportement inconnu : première extension de R8                  |
| Perte de 2 nœuds RabbitMQ sur 3                            | Rare ; l'outbox devrait conserver les événements                             | Hypothèse non vérifiée                                           |
| Charge en écriture, au-delà de 100 utilisateurs, endurance | Trafic supposé surtout en lecture ; le cluster du lab est déjà à son maximum | Point de rupture inconnu                                         |
| Consommateur de `fraud.alert`                              | Il n'existe pas ; son contrat est provisoire                                 | Seul le format publié est protégé                                |
| Versions différentes de deux services déployées ensemble   | Les quatre images portent la même étiquette                                  | Fenêtre de risque pendant un déploiement progressif              |
| Firefox, Safari, mobile                                    | Un seul navigateur en CI pour rester sous 5 minutes                          | Défaut propre à un navigateur non vu                             |
| Accessibilité au lecteur d'écran                           | axe ne détecte qu'une partie des problèmes ; il faut un audit humain         | Conformité WCAG **non démontrée**, seulement contrôlée en partie |
| Contenu des photos (coordonnées dans une image)            | La modération ne lit que le texte                                            | Contournement possible de R1                                     |
| Pages connectées par ZAP ; sauvegarde et restauration      | Scan authentifié de l'application non configuré ; base du lab jetable        | À traiter avant une vraie mise en service                        |

# Partie 2. Plan de test de la v1.0.0

**Périmètre.** Les parcours US-01 à US-12 et les dix risques de la partie 1, sur les quatre images d'un même commit de `develop`. Exclusions : section 10. La version actuelle est 0.1.0 ; l'étiquette `v1.0.0` sera posée sur `main` après livraison.

**Environnements.** CI pour les étages PR et nuit ; staging EKS recréé par `infra/aws/up.sh` pour la charge, ZAP et `test-auth.sh` ; production pour la vérification après livraison.

**Critères d'entrée.** Périmètre figé ; CI verte sur le commit candidat ; ses images publiées ; staging `Synced` et `Healthy` dans Argo CD sur ce commit.

| Critère de sortie                                                       | État au 30 décembre 2026                                                                        |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Les huit vérifications obligatoires sont vertes                         | Atteint sur `develop`                                                                           |
| Nuit verte sur le code livré (mutation ≥ 85 %, résilience, charge)      | Atteint sur la branche COL-35, fusionnée depuis ; à confirmer sur `develop`                     |
| Charge sur staging : p95 < 300 ms, erreurs < 1 %                        | **À refaire** : dernière mesure le 22 décembre, avant les limites de temps et la nouvelle sonde |
| ZAP sur staging sans alerte High non justifiée ; `test-auth.sh` complet | **À refaire** : dernier passage le 22 décembre                                                  |
| Aucune anomalie bloquante ni majeure ouverte                            | Atteint : A1 corrigée, A2 est mineure                                                           |

**Gestion des anomalies.** Chaque anomalie devient un ticket Jira : étapes, attendu, obtenu, commit, risque concerné. Sa correction commence par un test qui la reproduit. Un test intermittent est traité comme une anomalie : on cherche sa cause, on ne se contente pas de relancer.

| Gravité   | Définition                                                        | Délai                |
| --------- | ----------------------------------------------------------------- | -------------------- |
| Bloquante | Donnée perdue ou exposée, accès non autorisé, parcours impossible | Correction immédiate |
| Majeure   | Risque critique ou élevé touché, contournement possible           | Avant la livraison   |
| Mineure   | Gêne sans perte, ou défaut du test lui-même                       | Version suivante     |

| Anomalie connue                                                                                                                                                                                                                  | Risque | Gravité proposée | État                                                                                                                                                                                                             |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A1** Sur une machine de CI chargée, ouvrir une connexion à PostgreSQL a dépassé 1,5 s : 3 soumissions simultanées sur 5 ont reçu 503 ([exécution](https://github.com/Joosxphh/collector-shop/actions/runs/52731805913))        | R8     | Majeure          | **Corrigée** : un budget unique de 4 s couvre l'ouverture et les requêtes. Reproduite par un test (ouverture de 2,5 s) : 5 réponses 503 avant, 5 réponses 201 après ([détail](tests/resilience.md))              |
| **A2** ZAP s'arrête parfois au démarrage (code 3), cause inconnue                                                                                                                                                                | R10    | Mineure          | **Surveillée** : trois essais au plus dans ce seul cas, jamais sur une alerte. Le journal de chaque essai manqué est publié (`zap-essai-<n>.log`) ; l'anomalie reste ouverte jusqu'à ce que la cause soit connue |
| **A3** Le test « refuse un cookie altéré » échouait environ une fois sur 256 : les deux derniers caractères ne codent que 8 bits, et la valeur « altérée » pouvait être identique à l'originale. Défaut du test, pas du contrôle | R5     | Mineure          | **Corrigée** : reproduite avec la graine 127 ; le test inverse désormais un bit des octets décodés, sur un cookie toujours identique                                                                             |

**Arrêt et reprise.** La campagne s'arrête si une anomalie est bloquante ou si staging n'est plus joignable. Elle reprend sur un nouveau commit, depuis les critères d'entrée.
