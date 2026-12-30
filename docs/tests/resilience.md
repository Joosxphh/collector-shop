# Tests de résilience (COL-35)

Que voit l'utilisateur quand PostgreSQL, RabbitMQ ou le serveur SMTP tombe, ralentit ou se tait ? Ces tests répondent en injectant la panne entre le service et sa dépendance, avec [Toxiproxy](https://github.com/Shopify/toxiproxy). Le service, la base et le broker sont réels (Testcontainers).

```bash
pnpm test:resilience                    # les trois services, environ 3 minutes, Docker requis
pnpm test:resilience catalog-service    # un seul
```

- **Tests** : `apps/*/test/resilience/*.resilience.ts`. Pannes : `apps/catalog-service/test/support/toxiproxy.ts`.
- **Quand** : chaque nuit (workflow `Nuit`, job `resilience`), pas à chaque PR. Les temps mesurés sont publiés dans l'artefact `resilience`.
- **Méthode** : les tests ont été écrits et lancés avant toute correction, puis le code a été corrigé sans les modifier. Avant : 19 échecs sur 27. Après : 27 réussites.

| Panne     | Injection Toxiproxy | Ce qu'elle simule                                               |
| --------- | ------------------- | --------------------------------------------------------------- |
| **Coupé** | `reset_peer`        | Processus arrêté : chaque connexion est rejetée                 |
| **Lent**  | `latency`           | Réseau ou serveur saturé : 8 s (PostgreSQL) ou 2 s (RabbitMQ)   |
| **Muet**  | `timeout`           | Connexion ouverte, mais aucune réponse : le cas le plus piégeux |

## Résultats

Mesures sur le poste de développement, avec les délais de reprise courts des tests (0,3 s ; 5 s par défaut en service pour l'outbox).

### PostgreSQL lent ou muet

| Requête                                 | Attendu             | Avant                                            | Après               |
| --------------------------------------- | ------------------- | ------------------------------------------------ | ------------------- |
| `GET /articles`, `GET /articles/:id`    | 503 en moins de 5 s | Aucune réponse au bout de 12 s                   | 503 en 3,0 s        |
| `POST /articles`                        | 503 en moins de 5 s | Aucune réponse au bout de 12 s                   | 503 en 3,0 s        |
| 30 lectures simultanées (pool de 10)    | 503 en moins de 5 s | Aucune réponse au bout de 12 s                   | 503 en 3,0 s        |
| `GET /notifications`                    | 503 en moins de 5 s | Aucune réponse au bout de 12 s                   | 503 en 1,5 à 3,0 s  |
| `GET /health/ready` (trois services)    | 503 en moins de 2 s | 404 : la sonde n'existait pas                    | 503 en 1,0 s        |
| `GET /health`                           | 200                 | 200                                              | 200                 |
| Retour à la normale                     | Sans redémarrage    | 26 à 43 ms                                       | 22 à 23 ms          |
| Soumission abandonnée (PostgreSQL lent) | Aucun article créé  | **Article créé après coup**, à l'insu du vendeur | Transaction annulée |

Le client reçoit seulement `Service momentanément indisponible. Réessayez dans quelques instants.` La cause va dans les journaux.

### Soumission répétée avec la même `Idempotency-Key`

| Scénario                                                    | Avant                             | Après                                          |
| ----------------------------------------------------------- | --------------------------------- | ---------------------------------------------- |
| Première soumission sous PostgreSQL lent, puis nouvel essai | 2 articles, 2 `article.submitted` | 1 article, 1 événement                         |
| `COMMIT` de 5 s, puis nouvel essai                          | Attente de plus de 5 s            | 503 en 3,0 s, puis 201 en 2,0 s : même article |

### RabbitMQ coupé ou lent

| Scénario                                             | Attendu                      | Avant  | Après  |
| ---------------------------------------------------- | ---------------------------- | ------ | ------ |
| Coupé : `POST /articles`                             | 201, sans attendre le broker | 22 ms  | 36 ms  |
| Coupé : publication après le retour du broker        | Aucun événement perdu        | 0,5 s  | 0,6 s  |
| Lent : 5 articles contrôlés, avec messages en double | Sans doublon                 | 2,4 s  | 2,5 s  |
| Lent : 5 résultats de modération publiés             | Aucun perdu                  | 51,6 s | 57,7 s |
| Lent, puis connexion perdue : reprise complète       | Aucun perdu, sans doublon    | 83,8 s | 83,8 s |
| Lent : 5 notifications créées                        | Sans doublon                 | 2,3 s  | 2,4 s  |

### SMTP coupé ou muet

| Scénario                                        | Avant         | Après         |
| ----------------------------------------------- | ------------- | ------------- |
| 15 notifications créées en base (coupé, muet)   | 1,0 s ; 0,9 s | 1,3 s ; 1,0 s |
| 15 emails envoyés après le retour (coupé, muet) | 0,8 s ; 0,3 s | 0,9 s ; 0,3 s |

Le comportement attendu pour RabbitMQ et SMTP était déjà là : outbox, reprise des emails, consommateurs idempotents. Le code n'a pas changé, les écarts sont ceux de la mesure.

## Ce qui a été corrigé

### Une limite de temps par requête HTTP

Le paquet [`@collector/database`](../../packages/database) est commun aux trois services.

| Limite                                                            | Valeur | Rôle                                                             |
| ----------------------------------------------------------------- | ------ | ---------------------------------------------------------------- |
| Accès à la base d'une requête HTTP, toutes requêtes SQL comprises | 3 s    | Compter par requête SQL aurait additionné les délais             |
| Obtenir une connexion (nouvelle, ou libre dans le pool)           | 1,5 s  | S'ajoute au pire à la précédente : 4,5 s, sous les 5 s attendues |
| Sonde de disponibilité                                            | 1 s    | Sous le `timeoutSeconds` de 2 s de Kubernetes                    |
| Requête SQL hors HTTP (consommateurs, outbox, migrations)         | 30 s   | Aucun client n'attend, mais un traitement ne reste pas bloqué    |

La limite de 30 s vaut aussi pour chaque requête d'une **migration** : une création d'index plus longue, sur une grosse table, serait interrompue.

Passé le délai, la connexion est **détruite**, pas rendue au pool. L'option `query_timeout` du pilote `pg` ne suffisait pas : elle rend l'erreur mais garde la connexion bloquée, que le `ROLLBACK` puis les requêtes suivantes auraient attendue. Connexion fermée sans `COMMIT`, PostgreSQL annule la transaction.

### Deux sondes distinctes

- `/health` (démarrage et vie) n'interroge pas la base. Redémarrer un pod ne répare pas PostgreSQL.
- `/health/ready` (disponibilité) l'interroge : Kubernetes retire le pod du Service, puis le remet dès que la base répond.

### Une clé d'idempotence à la soumission

Annuler la transaction ne couvre pas tout : si la réponse au `COMMIT` se perd, l'article est créé alors que le vendeur voit une erreur. S'il recommence, il ne doit pas en créer un second.

- L'application web génère une clé par formulaire et la renvoie à chaque nouvel essai, dans l'en-tête `Idempotency-Key` de `POST /articles` (facultatif, 16 à 64 caractères).
- L'index unique partiel `uq_articles_idempotency_key` porte sur le vendeur et la clé : un vendeur ne peut pas obtenir l'article d'un autre avec sa clé.
- Le second appel reçoit 201 et l'article déjà créé, dans son état actuel, sans nouvel événement.
- Si le contenu a changé entre deux essais avec la même clé, c'est l'article **déjà créé** qui est renvoyé, sans les modifications.

## Limites connues et risques assumés

- **PostgreSQL en panne pour tous.** Tous les pods échouent à la sonde en même temps et sont retirés. C'est alors la gateway qui répond, avec sa propre erreur, et non notre message. Le client n'attend pas pour autant, et les pods reviennent d'eux-mêmes. Notre 503 sert pendant les quelques secondes avant le retrait, et quand un seul pod est touché.
- **RabbitMQ lent.** La publication reste lente : environ 50 s pour 5 résultats avec 2 s de latence. Avant son premier envoi sur une connexion, le service déclare l'exchange et les files, soit environ 18 allers-retours. Rien n'est perdu et l'utilisateur n'attend pas : le code n'est pas modifié.
- **Pannes non couvertes** : Keycloak, la gateway et l'arrêt d'un nœud Kubernetes (pour RabbitMQ : [expérience COL-30](../experiments/col-30-rabbitmq-kubernetes.md)).
