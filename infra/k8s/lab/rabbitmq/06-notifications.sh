#!/usr/bin/env bash
# COL-18 à COL-20 : parcours de bout en bout par la gateway, jusqu'aux notifications.
#
# Un acheteur s'abonne à une catégorie et suit un article ; un vendeur soumet des articles puis
# change un prix. Vérifie aussi l'authentification sur les routes de notification-service.
# Usage : infra/k8s/lab/rabbitmq/06-notifications.sh
set -euo pipefail
# shellcheck source=infra/k8s/lab/rabbitmq/lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

NOTIFICATION_URL="${NOTIFICATION_URL:-http://localhost:8080/api/notification}"
MAILPIT_API="${MAILPIT_API:-http://localhost:8026/api/v1}"
BUYER_TOKEN="$("${REPO_ROOT}/infra/keycloak/get-token.sh" acheteur)"
prepare_seller
TITLE="Figurine Star Wars 1978 $(date +%s)"

# status <méthode> <chemin> [options curl...] : code HTTP de notification-service.
status() {
  local method="$1" path="$2"
  shift 2
  curl -s -o /dev/null -w '%{http_code}' -X "${method}" "$@" "${NOTIFICATION_URL}${path}"
}
# buyer <méthode> <chemin> [corps JSON] : réponse de l'API, pour l'acheteur connecté.
buyer() {
  local method="$1" path="$2" body="${3:-}"
  curl -sf -X "${method}" -H "Authorization: Bearer ${BUYER_TOKEN}" \
    -H 'Content-Type: application/json' ${body:+--data "${body}"} "${NOTIFICATION_URL}${path}"
}
# messages_about <article> : textes des notifications de l'acheteur sur cet article.
messages_about() {
  local id="$1"
  buyer GET '/notifications?limit=50' |
    jq -r --arg id "${id}" '[.items[] | select(.articleId == $id) | .message] | join(" | ")'
}
emails_about() {
  local subject="$1"
  curl -sf -G "${MAILPIT_API}/search" --data-urlencode "query=subject:\"${subject}\"" |
    jq -r '[.messages[].To[].Address] | join(" ")'
}
# wait_for <valeur attendue> <commande...> : dernière valeur obtenue, en 15 secondes au plus.
wait_for() {
  local expected="$1" value="" deadline=$((SECONDS + 15))
  shift
  while ((SECONDS < deadline)); do
    value="$("$@")"
    [[ "${value}" == "${expected}" ]] && break
    sleep 0.3
  done
  echo "${value}"
}
submit() {
  local description="$1"
  api_post "${SELLER_TOKEN}" /articles "$(jq -c --arg title "${TITLE}" --arg text "${description}" \
    '. + {title: $title, description: $text, priceCents: 12000}' <<<"${ARTICLE_JSON}")" | jq -r .id
}

log "Authentification sur les routes de notification-service"
ADMIN_TOKEN="$("${REPO_ROOT}/infra/keycloak/get-token.sh" admin)"
check "GET /health sans jeton" 200 "$(status GET /health)"
check "GET /notifications sans jeton" 401 "$(status GET /notifications)"
check "GET /notifications, en-têtes x-user-* forgés sans jeton" 401 \
  "$(status GET /notifications -H 'x-user-id: pirate' -H 'x-user-roles: WyJhY2hldGV1ciJd')"
check "GET /notifications, jeton sans le rôle acheteur" 403 \
  "$(status GET /notifications -H "Authorization: Bearer ${ADMIN_TOKEN}")"
check "GET /notifications, jeton acheteur" 200 \
  "$(status GET /notifications -H "Authorization: Bearer ${BUYER_TOKEN}")"
# L'adresse vient du jeton : celle envoyée par le client est remplacée par Envoy.
check "abonnement à la catégorie, en-tête x-user-email forgé" 204 \
  "$(status PUT "/interests/${CATEGORY_ID}" -H "Authorization: Bearer ${BUYER_TOKEN}" \
    -H 'x-user-email: pirate@collector.test')"

log "US-10 : préférences de l'acheteur"
preferences="$(buyer PATCH /preferences \
  '{"newArticle":{"inApp":true,"email":true},"priceChange":{"inApp":true,"email":false}}')"
check "nouvel article : en app et par email" true \
  "$(jq -r '.newArticle.inApp and .newArticle.email' <<<"${preferences}")"

log "US-11 : nouvel article dans un centre d'intérêt"
rejected="$(submit 'Trop court')"
article="$(submit 'Figurine complète de 1978, en très bon état, dans sa boîte.')"
new_article='Nouvel article à 120 € dans une catégorie que vous suivez'
check "notification dans l'application" "${new_article}" \
  "$(wait_for "${new_article}" messages_about "${article}")"
check "un seul email, à l'adresse du jeton" acheteur@collector.test \
  "$(wait_for acheteur@collector.test emails_about "Nouvel article : ${TITLE}")"
check "article rejeté par la modération" REJETE \
  "$(sql "SELECT status FROM catalog.articles WHERE id = '${rejected}'")"
check "aucune notification pour l'article rejeté" "" "$(messages_about "${rejected}")"

log "US-09 et US-12 : baisse de prix d'un article suivi"
buyer PUT "/followed-articles/${article}"
check "prix modifié par le vendeur" 9500 "$(curl -sf -X PATCH \
  -H "Authorization: Bearer ${SELLER_TOKEN}" -H 'Content-Type: application/json' \
  --data '{"priceCents":9500}' "${BASE_URL}/articles/${article}/price" | jq -r .priceCents)"
both="Prix en baisse : 120 € → 95 € | ${new_article}"
check "notification de la baisse" "${both}" "$(wait_for "${both}" messages_about "${article}")"
check "changement analysé par la détection de fraude" "12000 9500 f" "$(wait_for "12000 9500 f" sql \
  "SELECT concat_ws(' ', previous_price_cents, new_price_cents, left(suspicious::text, 1))
   FROM moderation.price_changes WHERE article_id = '${article}'")"

log "Lecture d'une notification"
notification="$(buyer GET '/notifications?unread=true' | jq -r '.items[0].id')"
check "marquée comme lue" true \
  "$(buyer PATCH "/notifications/${notification}/read" | jq -r '.readAt != null')"
check "absente des non lues" 0 "$(buyer GET '/notifications?unread=true&limit=50' |
  jq --arg id "${notification}" '[.items[] | select(.id == $id)] | length')"
buyer DELETE "/interests/${CATEGORY_ID}"

log "Files"
sleep "${STATS_REFRESH_SECONDS}"
for queue in notification.published-articles notification.price-changes moderation.price-changes; do
  check "messages restants dans ${queue}" 0 "$(queue_messages "${queue}")"
  check "messages restants dans ${queue}.dlq" 0 "$(queue_messages "${queue}.dlq")"
done
finish
