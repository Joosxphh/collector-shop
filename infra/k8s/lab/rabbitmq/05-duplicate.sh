#!/usr/bin/env bash
# COL-30, scénario 5 : même message livré deux fois, un seul effet.
#
# Rejoue, tels quels (même eventId), les messages d'un article déjà traité : article.submitted
# vers moderation-service, puis article.approved vers catalog-service.
# Usage : infra/k8s/lab/rabbitmq/05-duplicate.sh
set -euo pipefail
# shellcheck source=infra/k8s/lab/rabbitmq/lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

rmq_api_open
prepare_seller

log "Soumission d'un article, traité une première fois"
id="$(api_post "${SELLER_TOKEN}" /articles "${ARTICLE_JSON}" | jq -r .id)"
wait_sql 30 1 "SELECT count(*) FROM $(run_articles) AND status = 'PUBLIE'"
# Instantané des effets : article (dates comprises), décisions, prix observés, événements émis.
snapshot() {
  sql "SELECT jsonb_build_object(
    'article', (SELECT to_jsonb(a) FROM catalog.articles a WHERE id = '${id}'),
    'decisions', (SELECT jsonb_agg(d) FROM moderation.decisions d WHERE article_id = '${id}'),
    'prices', (SELECT jsonb_agg(p) FROM moderation.observed_prices p WHERE article_id = '${id}'),
    'events', (SELECT jsonb_agg(e ORDER BY e) FROM (
      SELECT type, id FROM catalog.outbox_events WHERE envelope->'payload'->>'articleId' = '${id}'
      UNION ALL
      SELECT type, id FROM moderation.outbox_events WHERE envelope->'payload'->>'articleId' = '${id}') e))"
}
envelope() {
  local schema="$1" type="$2"
  sql "SELECT envelope FROM ${schema}.outbox_events WHERE type = '${type}' AND envelope->'payload'->>'articleId' = '${id}'"
}
wait_sql 10 0 "SELECT count(*) FROM catalog.outbox_events WHERE published_at IS NULL"
before="$(snapshot)"

log "Deuxième livraison de article.submitted et de article.approved"
since="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
submitted="$(envelope catalog article.submitted)"
approved="$(envelope moderation article.approved)"
publish article.submitted "${submitted}"
publish article.approved "${approved}"
submitted_id="$(jq -r .eventId <<<"${submitted}")"
approved_id="$(jq -r .eventId <<<"${approved}")"
# seen <service> <motif> : le service a bien reçu le doublon et l'a reconnu.
seen() {
  local service="$1" pattern="$2" logs
  for _ in $(seq 1 40); do
    logs="$(k logs "deployment/${service}" --since-time="${since}")"
    if grep -q "${pattern}" <<<"${logs}"; then
      echo oui
      return 0
    fi
    sleep 0.5
  done
  echo non
}

log "Vérifications"
check "doublon reconnu par moderation-service" oui \
  "$(seen moderation-service "${submitted_id}.*already-processed")"
check "doublon reconnu par catalog-service" oui "$(seen catalog-service "${approved_id} déjà appliqué")"
after="$(snapshot)"
check "article, décision, prix et événements inchangés" oui \
  "$([[ "${before}" == "${after}" ]] && echo oui || echo non)"
jq -r '.events[] | "        \(.type)"' <<<"${after}"
check_no_loss 1
finish
