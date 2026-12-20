#!/usr/bin/env bash
# COL-30, scénario 2 : perte d'un nœud RabbitMQ pendant un envoi d'articles.
#
# Supprime de force un nœud (sans attendre la fin de son arrêt propre), 3 s après le début de
# l'envoi, puis vérifie qu'aucun message n'est perdu. Nœud visé :
# - leader : leader de la file moderation.articles ;
# - catalog-service ou moderation-service : nœud qui porte la connexion de ce service.
# Temps de reprise : plus longue interruption de chaque flux après la suppression, d'après les
# dates enregistrées en base, puis retour des 3 réplicas.
# Usage : infra/k8s/lab/rabbitmq/02-node-failure.sh [nœud visé, leader] [articles, 200] [débit/s, 20]
set -euo pipefail
# shellcheck source=infra/k8s/lab/rabbitmq/lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

TARGET="${1:-leader}"
COUNT="${2:-200}"
RATE="${3:-20}"
CODES="$(mktemp)"
trap 'rm -f "${CODES}"' EXIT
prepare_seller

# Connexions des services, une par ligne : « IP du client:port -> IP du nœud:port ».
connections="$(k exec "${RMQ}-server-0" -c rabbitmq -- rabbitmqctl -q list_connections name --formatter json |
  jq -r '.[].name')"
leader="$(queue_info "${QUEUE}" | jq -r '.leader | sub("^rabbit@"; "") | split(".")[0]')"
if [[ "${TARGET}" == "leader" ]]; then
  victim="${leader}"
else
  client_ip="$(k get pod -l "app.kubernetes.io/name=${TARGET}" -o jsonpath='{.items[0].status.podIP}')"
  node_ip="$(sed -nE "s/^${client_ip}:[0-9]+ -> ([0-9.]+):.*/\1/p" <<<"${connections}" | head -n 1)"
  victim="$(k get pod -l "app.kubernetes.io/name=${RMQ}" -o json |
    jq -r --arg ip "${node_ip}" '.items[] | select(.status.podIP == $ip) | .metadata.name')"
fi
[[ -n "${victim}" ]] || fail "nœud à supprimer introuvable (cible : ${TARGET})"
for survivor in "${RMQ}-server-0" "${RMQ}-server-1"; do
  [[ "${survivor}" != "${victim}" ]] && break
done
victim_uid="$(k get pod "${victim}" -o jsonpath='{.metadata.uid}')"
victim_ip="$(k get pod "${victim}" -o jsonpath='{.status.podIP}')"
log "Nœud visé : ${victim} (leader de ${QUEUE} : ${leader} ; connexions des services sur ce nœud : $(grep -c -- "-> ${victim_ip}:" <<<"${connections}" || true) sur $(wc -l <<<"${connections}"))"

log "Envoi de ${COUNT} articles à ${RATE}/s"
submit_many "${COUNT}" "${RATE}" >"${CODES}" &
submit_pid=$!
sleep 3
killed_at="$(now_ms)"
k delete pod "${victim}" --grace-period=0 --force --wait=false 2>/dev/null
wait "${submit_pid}"

log "Attente de la publication de tous les articles"
wait_sql 180 "${COUNT}" "SELECT count(*) FROM $(run_articles) AND status = 'PUBLIE'" || true

log "Attente du retour des 3 réplicas"
restored=""
for _ in $(seq 1 180); do
  pod="$(k get pod "${victim}" -o json 2>/dev/null |
    jq -r '"\(.metadata.uid) \(any(.status.conditions[]?; .type == "Ready" and .status == "True"))"')" || pod=""
  if [[ "${pod}" == *" true" && "${pod}" != "${victim_uid} "* ]] &&
    [[ "$(queue_info "${QUEUE}" "${survivor}" | jq '.online | length')" == 3 ]]; then
    restored="$(($(now_ms) - killed_at))"
    break
  fi
  sleep 0.5
done
[[ -n "${restored}" ]] || fail "le nœud ${victim} n'est pas revenu"

# max_gap <table> <colonne> <condition> : plus long intervalle entre deux événements du flux qui
# se termine après la suppression du nœud, en ms.
max_gap() {
  local table="$1" column="$2" condition="$3"
  sql "SELECT round(1000 * max(extract(epoch FROM gap))) FROM (
         SELECT ${column} AS at, ${column} - lag(${column}) OVER (ORDER BY ${column}) AS gap
         FROM ${table} WHERE ${condition}) flow
       WHERE at > to_timestamp(${killed_at} / 1000.0)"
}
ids="(SELECT id FROM $(run_articles))"
log "Temps de reprise (ms)"
printf '  %-58s %s\n' \
  "interruption des envois de catalog-service" \
  "$(max_gap catalog.outbox_events published_at "type = 'article.submitted' AND (envelope->'payload'->>'articleId')::uuid IN ${ids}")" \
  "interruption de la modération" \
  "$(max_gap moderation.decisions decided_at "article_id IN ${ids}")" \
  "interruption des publications d'articles" \
  "$(max_gap catalog.articles published_at "shop_id = '${SHOP_ID}'")" \
  "délai maximal entre soumission et publication d'un article" \
  "$(sql "SELECT round(1000 * max(extract(epoch FROM published_at - created_at))) FROM $(run_articles)")" \
  "dernier article publié, après la suppression du nœud" \
  "$(sql "SELECT round(1000 * extract(epoch FROM max(published_at)) - ${killed_at}) FROM $(run_articles)")" \
  "retour des 3 réplicas, après la suppression du nœud" "${restored}"
echo "  nouveau leader : $(queue_info "${QUEUE}" "${survivor}" | jq -r .leader)"

log "Vérifications"
check "soumissions acceptées (201)" "${COUNT}" "$(grep -c '^201$' "${CODES}")"
check_no_loss "${COUNT}"
finish
