#!/usr/bin/env bash
# Lance le test de charge tests/load/catalogue.js comme Job dans le cluster EKS, contre
# l'adresse publique d'un environnement, et relève le nombre de pods des HPA pendant le test.
# Documentation : docs/observabilite.md.
#
# Usage : infra/aws/load-test.sh [staging|production]     (défaut : staging)
# Sortie : résumé de k6 et nombre maximal de pods par HPA ; code 99 si un seuil n'est pas tenu.
set -euo pipefail
# shellcheck source=infra/aws/lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

ENVIRONMENT="${1:-staging}"
[[ "${ENVIRONMENT}" == staging || "${ENVIRONMENT}" == production ]] || fail "environnement inconnu : ${ENVIRONMENT}"
[[ -s "${GEN_DIR}/ca.crt" ]] || fail "autorité absente (${GEN_DIR}/ca.crt) : lancer infra/aws/up.sh"
require_aws_session

PUBLIC_HOST="$(k -n envoy-gateway-system get service "collector-gateway-${ENVIRONMENT}" \
  -o jsonpath='{.status.loadBalancer.ingress[0].hostname}')"
[[ -n "${PUBLIC_HOST}" ]] || fail "Gateway de ${ENVIRONMENT} sans adresse publique"
export ENVIRONMENT PUBLIC_URL="https://${PUBLIC_HOST}"
JOB="k6-catalogue-${ENVIRONMENT}"

log "Test de charge ${ENVIRONMENT} depuis le cluster (${PUBLIC_URL})"
k create namespace load-test --dry-run=client -o yaml | k apply -f - >/dev/null
k -n load-test create configmap k6-script --from-file="${REPO_ROOT}/tests/load/catalogue.js" \
  --dry-run=client -o yaml | k apply -f - >/dev/null
k -n load-test create configmap k6-ca --from-file=ca.crt="${GEN_DIR}/ca.crt" \
  --dry-run=client -o yaml | k apply -f - >/dev/null
k -n load-test delete job "${JOB}" --ignore-not-found --wait >/dev/null
# Seules ces variables sont remplacées (liste littérale, volontairement entre apostrophes).
# shellcheck disable=SC2016
envsubst '${PUBLIC_URL} ${ENVIRONMENT}' <"${AWS_DIR}/k8s/k6-job.yaml" | k apply -f - >/dev/null

# Nombre de pods de chaque HPA toutes les 10 secondes, jusqu'à la fin du Job.
declare -A max_pods=()
start=${SECONDS}
while true; do
  while read -r hpa replicas; do
    [[ -z "${hpa}" ]] && continue
    ((replicas > ${max_pods[${hpa}]:-0})) && max_pods[${hpa}]=${replicas}
  done < <(k -n "${ENVIRONMENT}" get hpa -o jsonpath='{range .items[*]}{.metadata.name} {.status.currentReplicas}{"\n"}{end}')
  status="$(k -n load-test get job "${JOB}" -o jsonpath='{.status.succeeded}/{.status.failed}')"
  [[ "${status}" != "/" ]] && break
  ((SECONDS - start < 900)) || fail "test de charge non terminé après 15 minutes"
  sleep 10
done

k -n load-test logs "job/${JOB}" | sed -n '/THRESHOLDS/,$p'
log "Pods au plus fort du test (HPA, 2 à 5)"
for hpa in "${!max_pods[@]}"; do printf '  %-22s %s\n' "${hpa}" "${max_pods[${hpa}]}"; done | sort
log "Nœuds"
k top nodes
[[ "${status}" == "1/" ]] || exit 99
