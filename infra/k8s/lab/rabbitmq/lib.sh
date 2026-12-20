#!/usr/bin/env bash
# Fonctions communes aux scripts de l'expérimentation COL-30. À inclure, pas à exécuter.

LAB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${LAB_DIR}/../../../.." && pwd)"
CONTEXT="k3d-collector-lab"
NS="collector"
RMQ="collector-rabbitmq"
QUEUE="moderation.articles"
DLQ="${QUEUE}.dlq"
RESULTS_QUEUE="catalog.moderation-results"
LAB_DB="collector_lab"
BASE_URL="${BASE_URL:-http://localhost:8080/api/catalog}"
RMQ_API_PORT="${RMQ_API_PORT:-15699}"
PORT_FORWARD_PID=""
FAILED=0

log() { printf '\n==> %s\n' "$*"; return 0; }
fail() { echo "ERREUR : $*" >&2; exit 1; }
now_ms() { date +%s%3N; return 0; }
k() { kubectl --context "${CONTEXT}" -n "${NS}" "$@"; }

# check <description> <attendu> <obtenu>
check() {
  local description="$1" expected="$2" actual="$3"
  if [[ "${expected}" == "${actual}" ]]; then
    printf '  OK    %-64s %s\n' "${description}" "${actual}"
  else
    printf '  ÉCHEC %-64s attendu %s, obtenu %s\n' "${description}" "${expected}" "${actual}"
    FAILED=$((FAILED + 1))
  fi
  return 0
}
finish() {
  echo
  [[ "${FAILED}" -eq 0 ]] || fail "${FAILED} vérification(s) en échec"
  echo "Résultat : toutes les vérifications passent"
  return 0
}

# --- PostgreSQL (docker compose), base collector_lab ---
pg() { docker compose --project-directory "${REPO_ROOT}" exec -T postgres psql -U "${POSTGRES_USER:-collector}" "$@"; }
sql() { local query="$1"; pg -d "${LAB_DB}" -qAtX -v ON_ERROR_STOP=1 -c "${query}"; }

# wait_sql <secondes> <valeur attendue> <requête> : attend que la requête renvoie la valeur.
wait_sql() {
  local timeout="$1" expected="$2" query="$3" value
  local deadline=$((SECONDS + timeout))
  while true; do
    value="$(sql "${query}")"
    [[ "${value}" == "${expected}" ]] && return 0
    if ((SECONDS >= deadline)); then
      echo "Délai de ${timeout} s dépassé : attendu ${expected}, obtenu ${value}" >&2
      return 1
    fi
    sleep 0.3
  done
}

# --- RabbitMQ ---
# queue_info <file> <pod> : leader, membres en ligne et messages, en JSON.
queue_info() {
  local queue="$1" pod="${2:-${RMQ}-server-0}"
  k exec "${pod}" -c rabbitmq -- rabbitmqctl -q list_queues name type leader members online \
    messages messages_ready --formatter json | jq -c --arg q "${queue}" '.[] | select(.name == $q)'
}
# Les files quorum ne publient leurs compteurs que toutes les 5 s (quorum_tick_interval) : une
# valeur lue juste après un envoi ou un traitement peut être périmée.
STATS_REFRESH_SECONDS=6
queue_messages() { local queue="$1"; queue_info "${queue}" | jq -r '.messages // 0'; }

# API de gestion, par un port-forward ouvert au premier appel de rmq_api_open.
rmq_api_open() {
  RMQ_USER="$(k get secret "${RMQ}-default-user" -o jsonpath='{.data.username}' | base64 -d)"
  RMQ_PASS="$(k get secret "${RMQ}-default-user" -o jsonpath='{.data.password}' | base64 -d)"
  k port-forward "svc/${RMQ}" "${RMQ_API_PORT}:15672" >/dev/null 2>&1 &
  PORT_FORWARD_PID=$!
  trap 'kill "${PORT_FORWARD_PID}" 2>/dev/null || true' EXIT
  for _ in $(seq 1 30); do
    rmq_api GET /overview >/dev/null 2>&1 && return 0
    sleep 0.5
  done
  fail "API de gestion RabbitMQ injoignable"
}
# rmq_api <méthode> <chemin> [corps JSON] ; identifiants lus sur l'entrée, absents de « ps ».
rmq_api() {
  local method="$1" path="$2" body="${3:-}"
  curl -sf -K - -X "${method}" -H 'Content-Type: application/json' \
    ${body:+--data "${body}"} "http://localhost:${RMQ_API_PORT}/api${path}" \
    <<<"user = \"${RMQ_USER}:${RMQ_PASS}\""
}
# publish <clé de routage> <message> : publie sur collector.events, comme un autre service.
publish() {
  local key="$1" payload="$2" body routed
  body="$(jq -nc --arg key "${key}" --arg payload "${payload}" '{routing_key: $key,
    payload: $payload, payload_encoding: "string",
    properties: {delivery_mode: 2, content_type: "application/json"}}')"
  routed="$(rmq_api POST /exchanges/%2F/collector.events/publish "${body}" | jq -r .routed)"
  [[ "${routed}" == "true" ]] || fail "message ${key} non routé"
}
# take_dlq : messages en lettres mortes, retirés de la file, en JSON.
take_dlq() {
  rmq_api POST "/queues/%2F/${DLQ}/get" \
    '{"count":100,"ackmode":"ack_requeue_false","encoding":"auto"}'
}
moderation_logs() { local since="$1"; k logs deployment/moderation-service --since-time="${since}" | sed 's/\x1b\[[0-9;]*m//g'; }

# --- API du catalogue, par la gateway (jetons Keycloak) ---
# api_post <jeton> <chemin> <corps> : réponse JSON, échec si le code n'est pas 2xx.
api_post() {
  local token="$1" path="$2" body="$3"
  curl -sf -X POST -H "Authorization: Bearer ${token}" -H 'Content-Type: application/json' \
    --data "${body}" "${BASE_URL}${path}"
}
# prepare_seller : jetons, catégorie et boutique propres à cette exécution.
prepare_seller() {
  local admin run
  run="COL-30 $(basename "$0" .sh) $(date +%Y%m%d-%H%M%S)"
  admin="$("${REPO_ROOT}/infra/keycloak/get-token.sh" admin)"
  SELLER_TOKEN="$("${REPO_ROOT}/infra/keycloak/get-token.sh" vendeur)"
  CATEGORY_ID="$(api_post "${admin}" /categories "{\"name\":\"${run}\"}" | jq -r .id)"
  SHOP_ID="$(api_post "${SELLER_TOKEN}" /shops "{\"name\":\"${run}\"}" | jq -r .id)"
  [[ -n "${CATEGORY_ID}" && -n "${SHOP_ID}" ]] || fail "préparation du vendeur impossible"
  ARTICLE_JSON="$(jq -nc --arg shop "${SHOP_ID}" --arg category "${CATEGORY_ID}" '{
    shopId: $shop, categoryId: $category, title: "Affiche de concert",
    description: "Affiche de concert 1984, signée par le groupe, en très bon état.",
    priceCents: 5000, shippingCents: 800,
    photoUrls: ["https://images.collector.test/1.jpg"]}')"
}
# submit_many <nombre> <débit par seconde> : une ligne « code HTTP » par article soumis.
submit_many() {
  local count="$1" rate="$2" urls=()
  for _ in $(seq 1 "${count}"); do urls+=(-o /dev/null "${BASE_URL}/articles"); done
  curl -s --rate "${rate}/s" -w '%{http_code}\n' -X POST \
    -H "Authorization: Bearer ${SELLER_TOKEN}" -H 'Content-Type: application/json' \
    --data "${ARTICLE_JSON}" "${urls[@]}"
}

# Articles de cette exécution (la boutique lui est propre).
run_articles() { echo "catalog.articles WHERE shop_id = '${SHOP_ID}'"; return 0; }

# check_no_loss <nombre> : chaque article soumis a été modéré et publié, exactement une fois.
check_no_loss() {
  local count="$1" ids
  ids="(SELECT id FROM $(run_articles))"
  check "articles enregistrés" "${count}" "$(sql "SELECT count(*) FROM $(run_articles)")"
  check "articles publiés" "${count}" \
    "$(sql "SELECT count(*) FROM $(run_articles) AND status = 'PUBLIE'")"
  check "décisions de modération" "${count}" \
    "$(sql "SELECT count(*) FROM moderation.decisions WHERE article_id IN ${ids}")"
  check "événements article.published" "${count}" \
    "$(sql "SELECT count(*) FROM catalog.outbox_events WHERE type = 'article.published' AND (envelope->'payload'->>'articleId')::uuid IN ${ids}")"
  check "événements en attente dans les outbox" 0 \
    "$(sql "SELECT (SELECT count(*) FROM catalog.outbox_events WHERE published_at IS NULL) + (SELECT count(*) FROM moderation.outbox_events WHERE published_at IS NULL)")"
  sleep "${STATS_REFRESH_SECONDS}"
  for queue in "${QUEUE}" "${DLQ}" "${RESULTS_QUEUE}" "${RESULTS_QUEUE}.dlq"; do
    check "messages restants dans ${queue}" 0 "$(queue_messages "${queue}")"
  done
}
