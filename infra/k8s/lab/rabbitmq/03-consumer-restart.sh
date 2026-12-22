#!/usr/bin/env bash
# COL-30, scénario 3 : moderation-service arrêté pendant un envoi, puis relancé.
#
# Usage : infra/k8s/lab/rabbitmq/03-consumer-restart.sh [nombre d'articles, 100 par défaut]
set -euo pipefail
# shellcheck source=infra/k8s/lab/rabbitmq/lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

COUNT="${1:-100}"
trap 'k scale deployment/moderation-service --replicas=1 >/dev/null' EXIT
prepare_seller

log "Arrêt de moderation-service"
k scale deployment/moderation-service --replicas=0
k wait pod -l app.kubernetes.io/name=moderation-service --for=delete --timeout=90s

log "Envoi de ${COUNT} articles, consommateur arrêté"
accepted="$(submit_many "${COUNT}" 50 | grep -c '^201$')"
check "soumissions acceptées (201)" "${COUNT}" "${accepted}"
wait_sql 30 0 "SELECT count(*) FROM catalog.outbox_events WHERE published_at IS NULL"
sleep "${STATS_REFRESH_SECONDS}"
check "messages en attente dans ${QUEUE}" "${COUNT}" "$(queue_messages "${QUEUE}")"
check "articles encore au statut SOUMIS" "${COUNT}" \
  "$(sql "SELECT count(*) FROM $(run_articles) AND status = 'SOUMIS'")"

log "Redémarrage de moderation-service"
restarted_at="$(now_ms)"
k scale deployment/moderation-service --replicas=1
wait_sql 120 "${COUNT}" "SELECT count(*) FROM $(run_articles) AND status = 'PUBLIE'"

log "Rattrapage"
sql "SELECT format('  première décision %s ms après la demande de redémarrage' || chr(10) ||
       '  %s décisions en %s ms, soit %s messages/s' || chr(10) ||
       '  dernier article publié %s ms après la demande de redémarrage',
       round(1000 * extract(epoch FROM min(d.decided_at)) - ${restarted_at}), count(*),
       round(1000 * extract(epoch FROM max(d.decided_at) - min(d.decided_at))),
       round((count(*) - 1) / extract(epoch FROM max(d.decided_at) - min(d.decided_at))),
       round(1000 * extract(epoch FROM max(a.published_at)) - ${restarted_at}))
     FROM catalog.articles a JOIN moderation.decisions d ON d.article_id = a.id
     WHERE a.shop_id = '${SHOP_ID}'"

log "Vérifications"
check_no_loss "${COUNT}"
finish
