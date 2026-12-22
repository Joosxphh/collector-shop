#!/usr/bin/env bash
# Scans OWASP ZAP d'un environnement EKS, par son adresse publique (comme un visiteur) :
#   - baseline (passif) : exploration de l'application web et des routes publiques ;
#   - API (actif) : catalog-service et notification-service, à partir de leur description
#     OpenAPI (docs/api/), authentifié avec le jeton du compte de test « vendeur ».
# Documentation : docs/security/zap.md.
#
# Usage : infra/aws/zap-scan.sh <étiquette> [staging|production]   (défaut : staging)
#   ex. infra/aws/zap-scan.sh avant ; infra/aws/zap-scan.sh apres
# Rapports : docs/security/zap/<étiquette>-{web,api-catalog,api-notification}.{html,json},
# sans l'adresse du NLB ni aucun jeton (masqués avant l'écriture dans le dépôt).
# Attention : le scan d'API envoie de vraies requêtes d'écriture (données de test en base).
set -euo pipefail
# shellcheck source=infra/aws/lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

LABEL="${1:?Usage : $0 <étiquette> [staging|production]}"
ENVIRONMENT="${2:-staging}"
[[ "${LABEL}" =~ ^[a-z0-9-]+$ ]] || fail "étiquette invalide : ${LABEL}"
[[ "${ENVIRONMENT}" == staging || "${ENVIRONMENT}" == production ]] || fail "environnement inconnu : ${ENVIRONMENT}"
[[ -s "${GEN_DIR}/ca.crt" ]] || fail "autorité absente (${GEN_DIR}/ca.crt) : lancer infra/aws/up.sh"
require_aws_session

ZAP_IMAGE="ghcr.io/zaproxy/zaproxy:2.17.1@sha256:d0fa70b1d435b883ed66ab97f8b50a5406dc75e9fbaeef80a8884293c8f9437c"
REPORTS="${REPO_ROOT}/docs/security/zap"
PUBLIC_HOST="$(k -n envoy-gateway-system get service "collector-gateway-${ENVIRONMENT}" \
  -o jsonpath='{.status.loadBalancer.ingress[0].hostname}')"
[[ -n "${PUBLIC_HOST}" ]] || fail "Gateway de ${ENVIRONMENT} sans adresse publique"
BASE_URL="https://${PUBLIC_HOST}"

WORK="$(mktemp -d)"
trap 'rm -rf "${WORK}"' EXIT
chmod 777 "${WORK}"
cp "${REPO_ROOT}/tests/security/zap/auth-hook.py" "${GEN_DIR}/ca.crt" "${WORK}/"

zap() {
  local status=0
  docker run --rm -v "${WORK}:/zap/wrk:rw" \
    -e ZAP_TOKEN_URL="${BASE_URL}/keycloak/realms/collector/protocol/openid-connect/token" \
    -e ZAP_TEST_USER=vendeur -e ZAP_TEST_PASSWORD="${ZAP_TEST_PASSWORD:-vendeur}" \
    -e ZAP_AUTH_HOST="${PUBLIC_HOST}" -e ZAP_CA_FILE=/zap/wrk/ca.crt \
    "${ZAP_IMAGE}" "$@" >"${WORK}/zap.log" 2>&1 || status=$?
  # 0 : aucune alerte, 2 : avertissements (-I les ignore), 1 : règle en échec ; 3 : erreur.
  if ((status == 3)); then
    tail -20 "${WORK}/zap.log" >&2
    fail "ZAP n'a pas pu terminer le scan"
  fi
  grep -E '^(WARN|FAIL)-NEW' "${WORK}/zap.log" | sed "s#${PUBLIC_HOST}#<${ENVIRONMENT}>#g" || true
}

# Masque l'adresse du NLB, les jetons (JWT) et les paramètres de Keycloak qui la contiennent
# encodée (client_data), puis vérifie qu'il n'en reste rien.
publish() {
  local name="$1" file
  for file in "${WORK}/${name}.html" "${WORK}/${name}.json"; do
    sed -E -e "s#${PUBLIC_HOST//./\\.}#${ENVIRONMENT}.collector-shop.example#g" \
      -e 's#eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+#<jeton>#g' \
      -e 's~(client_data(=|&#x3d;|%3D))[A-Za-z0-9_%-]+~\1<masque>~g' \
      "${file}" >"${REPORTS}/${LABEL}-$(basename "${file}")"
  done
  if grep -lE "${PUBLIC_HOST%%-*}|Bearer [A-Za-z0-9]|eyJ[A-Za-z0-9_-]{20,}" "${REPORTS}/${LABEL}-${name}".*; then
    fail "adresse ou jeton encore présent dans les rapports ci-dessus"
  fi
}

mkdir -p "${REPORTS}"
log "Baseline (passif) : application web et routes publiques de ${ENVIRONMENT}"
zap zap-baseline.py -t "${BASE_URL}/" -m 3 -I -J web.json -r web.html
publish web

for service in catalog notification; do
  log "API ${service}-service (actif, authentifié) sur ${ENVIRONMENT}"
  jq --arg url "${BASE_URL}/api/${service}" '.servers = [{url: $url}]' \
    "${REPO_ROOT}/docs/api/${service}-service.openapi.json" >"${WORK}/${service}.openapi.json"
  zap zap-api-scan.py -t "/zap/wrk/${service}.openapi.json" -f openapi -I \
    --hook=/zap/wrk/auth-hook.py -J "api-${service}.json" -r "api-${service}.html" \
    -z '-config scanner.maxScanDurationInMins=20 -config scanner.maxRuleDurationInMins=3'
  publish "api-${service}"
done

log "Rapports écrits dans docs/security/zap/ (${LABEL}-*)"
