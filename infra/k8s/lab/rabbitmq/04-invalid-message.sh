#!/usr/bin/env bash
# COL-30, scénario 4 : message invalide, envoyé en lettres mortes après le nombre d'essais prévu.
#
# Deux cas, selon la stratégie du consommateur (QueueConsumer, @collector/messaging) :
# - message illisible : aucun nouvel essai n'y changerait rien, il est écarté au 1er essai ;
# - message bien formé mais dont le traitement échoue à chaque fois (ici un vendeur de plus de
#   64 caractères, refusé par PostgreSQL) : écarté au 5e essai.
# Le cas 3 montre pourquoi les essais sont comptés par le consommateur.
# Un article valide, envoyé ensuite, vérifie que la file n'est pas bloquée.
# Usage : infra/k8s/lab/rabbitmq/04-invalid-message.sh
set -euo pipefail
# shellcheck source=infra/k8s/lab/rabbitmq/lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

MAX_ATTEMPTS=5
rmq_api_open
# Ce script vide les lettres mortes au fil de l'eau : il n'y touche pas si elles servent déjà.
[[ "$(queue_messages "${DLQ}")" == 0 ]] || fail "${DLQ} contient déjà des messages : les analyser d'abord"
prepare_seller
since="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

# wait_dlq <secondes> : attend un message en lettres mortes, le retire et l'affiche (JSON).
wait_dlq() {
  local timeout="$1" messages
  local deadline=$((SECONDS + timeout))
  while ((SECONDS < deadline)); do
    messages="$(take_dlq)"
    if [[ "$(jq length <<<"${messages}")" != 0 ]]; then
      echo "${messages}"
      return 0
    fi
    sleep 0.2
  done
  fail "aucun message dans ${DLQ} après ${timeout} s"
}

log "Cas 1 : message illisible"
started="$(now_ms)"
publish article.submitted '{illisible'
dead="$(wait_dlq 30)"
echo "  en lettres mortes après environ $(($(now_ms) - started)) ms"
check "contenu conservé en lettres mortes" '{illisible' "$(jq -r '.[0].payload' <<<"${dead}")"
check "nouveaux essais" 0 "$(moderation_logs "${since}" | grep -c 'remis en file' || true)"

log "Cas 2 : échec à chaque traitement"
event_id="$(cat /proc/sys/kernel/random/uuid)"
poison="$(jq -nc --arg event "${event_id}" --arg category "${CATEGORY_ID}" --argjson article "${ARTICLE_JSON}" '{
  eventId: $event, type: "article.submitted", version: 1, occurredAt: (now | todate), source: "col-30",
  payload: {articleId: $event, sellerId: ("x" * 65), categoryId: $category, title: $article.title,
    description: $article.description, photoUrls: $article.photoUrls,
    price: {amountInCents: 5000, currency: "EUR"}}}')"
started="$(now_ms)"
publish article.submitted "${poison}"
dead="$(wait_dlq 60)"
echo "  en lettres mortes après environ $(($(now_ms) - started)) ms"
check "message conservé en lettres mortes" "${event_id}" "$(jq -r '.[0].payload | fromjson.eventId' <<<"${dead}")"
logs="$(moderation_logs "${since}")"
check "remises en file" "$((MAX_ATTEMPTS - 1))" "$(grep -c 'remis en file' <<<"${logs}" || true)"
check "abandon au dernier essai" 1 "$(grep -c "après ${MAX_ATTEMPTS} essais" <<<"${logs}" || true)"
check "décision enregistrée" 0 "$(sql "SELECT count(*) FROM moderation.decisions WHERE event_id = '${event_id}'")"

log "Cas 3 : effet de x-delivery-limit = 2 selon le mode de refus (file temporaire)"
probe="$(k exec -i deployment/moderation-service -- node --input-type=module - <"${LAB_DIR}/delivery-limit-probe.mjs")"
jq -r '"  \(.method) : \(.deliveries) livraisons, " +
  (if .dropped then "écarté par le broker" else "toujours en file" end) +
  ", derniers compteurs : x-acquired-count \(.last.acquired), x-delivery-count \(.last.delivery)"' <<<"${probe}"
check "nack avec remise en file : limite sans effet" false "$(jq -r 'select(.method == "nack").dropped' <<<"${probe}")"
check "reject avec remise en file : limite appliquée" true "$(jq -r 'select(.method == "reject").dropped' <<<"${probe}")"

log "La file n'est pas bloquée : un article valide est publié"
api_post "${SELLER_TOKEN}" /articles "${ARTICLE_JSON}" >/dev/null
wait_sql 30 1 "SELECT count(*) FROM $(run_articles) AND status = 'PUBLIE'"
check_no_loss 1
finish
