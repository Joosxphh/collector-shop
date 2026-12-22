# ADR 0012 : Pattern outbox pour publier les événements

- Statut : acceptée (COL-14)
- Date : 2026-12-17
- Complète : [ADR 0004, RabbitMQ](0004-rabbitmq.md) et [ADR 0006, PostgreSQL](0006-postgresql-schema-par-service.md)

## Contexte

Quand un vendeur soumet un article (US-06), catalog-service doit à la fois enregistrer l'article dans PostgreSQL et publier l'événement `article.submitted` sur RabbitMQ, pour que moderation-service le contrôle. De même, un article publié doit produire `article.published`.

Ces deux écritures portent sur deux systèmes distincts : aucune transaction ne les couvre ensemble. Sans précaution, deux incohérences sont possibles :

- l'article est enregistré mais l'événement n'est jamais publié (broker indisponible, service arrêté entre les deux) : l'article reste bloqué au statut `SOUMIS`, sans jamais être modéré ;
- l'événement est publié mais l'enregistrement échoue ensuite : les autres services réagissent à un article qui n'existe pas.

Le critère retenu : **aucun événement ne doit être perdu**, même si RabbitMQ est indisponible au moment de la soumission, et la soumission ne doit pas échouer pour autant.

## Décision

Appliquer le **pattern outbox transactionnelle** dans catalog-service :

1. **Écriture.** Le changement métier et l'événement sont enregistrés **dans la même transaction PostgreSQL** : l'événement (enveloppe complète de `@collector/contracts`) est inséré dans la table `catalog.outbox_events`. L'événement existe si et seulement si le changement est validé.
2. **Relais.** Un relais intégré au service lit les événements en attente (`published_at IS NULL`), dans l'ordre d'enregistrement, et les publie sur l'exchange topic durable `collector.events` : messages persistants, canal en mode confirmation (_publisher confirms_). Un événement n'est marqué envoyé (`published_at`) qu'**après la confirmation du broker**.
3. **Échec.** Si la publication échoue, l'événement reste en attente (`attempts`, `last_error` renseignés) et le relais réessaie après un délai ; le lot s'arrête au premier échec pour conserver l'ordre. La connexion AMQP est rouverte automatiquement.
4. **Concurrence.** Le lot est verrouillé avec `FOR UPDATE SKIP LOCKED` : plusieurs réplicas du service peuvent relayer sans publier deux fois le même événement en parallèle.
5. **Réactivité.** Le relais scrute la table périodiquement (1 s par défaut) et il est prévenu dès qu'une transaction validée ajoute un événement : en fonctionnement normal, la publication est quasi immédiate.

La garantie obtenue est une livraison **au moins une fois** : si le service s'arrête entre la confirmation du broker et la mise à jour de `published_at`, l'événement sera republié. L'identifiant `eventId` est transmis comme `messageId` AMQP pour que les consommateurs écartent les doublons (ADR 0004).

## Alternatives écartées

- **Publication directe après la validation de la transaction** (solution initiale de COL-14). Simple, sans table ni relais, mais un broker indisponible ou un arrêt du service juste après la validation fait perdre l'événement : il n'en reste qu'une ligne de journal, à republier à la main. Elle ne respecte pas le critère « aucun événement perdu ».
- **Capture des changements (CDC) avec Debezium.** Debezium lit le journal de PostgreSQL (WAL) et publie les changements, souvent combiné à une table outbox. La garantie est la même, sans scrutation, mais il faut opérer Kafka Connect (ou Debezium Server), activer la réplication logique (`wal_level=logical`) et donner un rôle de réplication, contraire au principe d'un utilisateur restreint par schéma (ADR 0006). C'est disproportionné pour le volume du POC et pour une équipe réduite.
- **Transaction distribuée (XA, validation en deux phases).** RabbitMQ ne la prend pas en charge, et elle couplerait la disponibilité du service à celle du broker.

## Conséquences

- La soumission d'un article ne dépend plus de la disponibilité de RabbitMQ : les événements s'accumulent dans l'outbox et partent au retour du broker. Ce comportement est vérifié par un test d'intégration qui arrête puis redémarre RabbitMQ pendant une soumission (l'événement part une fois, et une seule).
- Les consommateurs doivent être idempotents (déduplication sur `eventId`, ou transitions d'état qui ignorent un événement déjà appliqué).
- La table `outbox_events` grossit : les lignes envoyées devront être purgées périodiquement (par exemple au-delà de 7 jours). Non traité dans le POC.
- La latence de publication dépend du relais (quasi immédiate, au pire l'intervalle de scrutation) ; le nombre d'événements en attente et l'âge du plus ancien sont de bons indicateurs à exposer dans Prometheus (ADR 0009).
- Le même mécanisme sert à tout événement produit par catalog-service (`article.published` lors de la modération, COL-15) ; les autres services producteurs devront l'adopter de la même façon.
