#!/usr/bin/env bash
# COL-30, scénario 1 : parcours nominal (soumission, modération, publication).
#
# Soumet des articles un par un par la gateway et mesure, pour chacun, le délai entre l'envoi de
# la requête et sa visibilité dans le catalogue public, vu du client.
# Usage : infra/k8s/lab/rabbitmq/01-nominal.sh [nombre d'articles, 100 par défaut]
set -euo pipefail
# shellcheck source=infra/k8s/lab/rabbitmq/lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

COUNT="${1:-100}"
prepare_seller

log "Soumission de ${COUNT} articles, un par un"
durations=()
for _ in $(seq 1 "${COUNT}"); do
  start="$(now_ms)"
  id="$(api_post "${SELLER_TOKEN}" /articles "${ARTICLE_JSON}" | jq -r .id)"
  # 404 tant que l'article n'est pas publié.
  until curl -sf -o /dev/null "${BASE_URL}/articles/${id}"; do
    (($(now_ms) - start < 30000)) || fail "article ${id} non publié en 30 s"
    sleep 0.01
  done
  durations+=("$(($(now_ms) - start))")
done

log "Temps de bout en bout, vu du client (ms)"
printf '%s\n' "${durations[@]}" | jq -rs 'sort | "  min \(.[0]), médiane \(.[(length / 2) | floor]), " +
  "p95 \(.[((length * 0.95) | ceil) - 1]), max \(.[-1])"'

log "Détail côté services, médianes (ms)"
sql "SELECT format('  soumission -> décision : %s ; décision -> publication : %s',
       round(percentile_cont(0.5) WITHIN GROUP (ORDER BY 1000 * extract(epoch FROM d.decided_at - a.created_at))::numeric),
       round(percentile_cont(0.5) WITHIN GROUP (ORDER BY 1000 * extract(epoch FROM a.published_at - d.decided_at))::numeric))
     FROM catalog.articles a JOIN moderation.decisions d ON d.article_id = a.id
     WHERE a.shop_id = '${SHOP_ID}'"

log "Vérifications"
check_no_loss "${COUNT}"
check "articles publiés en moins de 5 secondes (US-07)" "${COUNT}" \
  "$(printf '%s\n' "${durations[@]}" | jq -s 'map(select(. < 5000)) | length')"
finish
