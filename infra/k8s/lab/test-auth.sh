#!/usr/bin/env bash
# Vérifie l'authentification (gateway) et l'autorisation (catalog-service) du labo COL-29.
#
# Prérequis : labo créé par setup.sh, Keycloak démarré (pnpm infra:up), jq.
# Usage : infra/k8s/lab/test-auth.sh
#
# L'origine de chaque réponse est contrôlée, pas seulement son code :
#   - réponse d'Envoy (rejet JWT) : texte brut, sans en-tête x-powered-by ;
#   - réponse de catalog-service (NestJS/Express) : JSON avec x-powered-by: Express.
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../../.." && pwd)"
GET_TOKEN="${REPO_ROOT}/infra/keycloak/get-token.sh"
BASE_URL="${BASE_URL:-http://localhost:8080/api/catalog}"
KEYCLOAK_URL="${KEYCLOAK_URL:-http://localhost:8180}"

passed=0
failed=0
RESPONSE_DIR="$(mktemp -d)"
trap 'rm -rf "${RESPONSE_DIR}"' EXIT

# request <méthode> <chemin> [options curl...] : remplit STATUS, HEADERS, BODY
request() {
  local method="$1" path="$2"
  shift 2
  STATUS="$(curl -s -o "${RESPONSE_DIR}/body" -D "${RESPONSE_DIR}/headers" -w '%{http_code}' \
    -X "${method}" "$@" "${BASE_URL}${path}")"
  HEADERS="$(tr -d '\r' <"${RESPONSE_DIR}/headers")"
  BODY="$(cat "${RESPONSE_DIR}/body")"
}

from_service() { grep -qi '^x-powered-by: Express' <<<"${HEADERS}"; }

# check <description> <code attendu> <origine attendue : gateway|service> [motif du corps]
check() {
  local description="$1" expected="$2" origin="$3" pattern="${4:-}" ok=1 actual_origin
  if from_service; then actual_origin=service; else actual_origin=gateway; fi
  [ "${STATUS}" = "${expected}" ] || ok=0
  [ "${actual_origin}" = "${origin}" ] || ok=0
  if [ -n "${pattern}" ] && ! grep -qE "${pattern}" <<<"${BODY}"; then ok=0; fi

  if [ "${ok}" = 1 ]; then
    passed=$((passed + 1))
    printf '  OK    %-58s %s (%s)\n' "${description}" "${STATUS}" "${actual_origin}"
  else
    failed=$((failed + 1))
    printf '  ÉCHEC %-58s attendu %s (%s), obtenu %s (%s)\n' \
      "${description}" "${expected}" "${origin}" "${STATUS}" "${actual_origin}"
    printf '        corps : %s\n' "${BODY:0:200}"
  fi
}

echo "Jetons de test (client collector-tests)"
ACHETEUR="$("${GET_TOKEN}" acheteur)" || exit 1
VENDEUR="$("${GET_TOKEN}" vendeur)" || exit 1
ADMIN="$("${GET_TOKEN}" admin)" || exit 1
# Signature altérée : on remplace la fin de la signature du jeton admin.
TAMPERED="${ADMIN%?????}AAAAA"
# Jeton valide, mais d'un autre émetteur (realm master).
MASTER="$(curl -s -d client_id=admin-cli -d grant_type=password \
  -d username="${KEYCLOAK_ADMIN:-admin}" -d password="${KEYCLOAK_ADMIN_PASSWORD:-admin}" \
  "${KEYCLOAK_URL}/realms/master/protocol/openid-connect/token" | jq -r .access_token)"

# Nom unique par exécution : les catégories sont persistées (un nom déjà pris donne 409).
CATEGORY_NAME="Test auth $(date +%Y%m%d-%H%M%S)-$$"
BODY_JSON=(-H 'Content-Type: application/json' --data "{\"name\":\"${CATEGORY_NAME}\"}")

echo
echo "Route publique"
request GET /health
check "GET /health sans jeton" 200 service '"status":"ok"'
request GET /categories
check "GET /categories sans jeton (US-03)" 200 service '^\['
request GET /articles
check "GET /articles sans jeton (US-04)" 200 service '"items":\['
request POST /articles -H 'Content-Type: application/json' --data '{}'
check "POST /articles sans jeton : route protégée" 401 gateway 'Jwt is missing'

echo
echo "Authentification à la gateway (401 avant le service)"
request POST /categories "${BODY_JSON[@]}"
check "sans jeton" 401 gateway 'Jwt is missing'
request POST /categories -H 'Authorization: Bearer pas-un-jwt' "${BODY_JSON[@]}"
check "jeton mal formé" 401 gateway 'Jwt'
request POST /categories -H "Authorization: Bearer ${TAMPERED}" "${BODY_JSON[@]}"
check "jeton admin à signature altérée" 401 gateway 'Jwt'
request POST /categories -H "Authorization: Bearer ${MASTER}" "${BODY_JSON[@]}"
check "jeton valide d'un autre émetteur (realm master)" 401 gateway 'Jwt'

echo
echo "Autorisation dans le service (POST /categories réservé à admin)"
request POST /categories -H "Authorization: Bearer ${VENDEUR}" "${BODY_JSON[@]}"
check "jeton vendeur" 403 service '"statusCode":403'
request POST /categories -H "Authorization: Bearer ${ACHETEUR}" \
  -H 'x-user-roles: WyJhZG1pbiJd' -H 'x-user-id: pirate' "${BODY_JSON[@]}"
check "jeton acheteur + en-têtes x-user-* forgés (rôle admin)" 403 service '"statusCode":403'
request POST /categories -H "Authorization: Bearer ${ADMIN}" "${BODY_JSON[@]}"
check "jeton admin" 201 service "\"name\":\"${CATEGORY_NAME}\""
request GET /categories
check "catégorie créée visible publiquement (US-03)" 200 service "\"name\":\"${CATEGORY_NAME}\""

echo
echo "Accès direct au service, sans passer par la gateway (NetworkPolicy)"
# direct_call <namespace> [labels] : affiche « <code HTTP> <code de sortie curl> ».
# La pause laisse au contrôleur de NetworkPolicy (kube-router) le temps de prendre en
# compte l'IP du nouveau pod ; sans elle, même un pod autorisé est refusé.
direct_call() {
  local namespace="$1" labels="${2:-}"
  kubectl -n "${namespace}" run "auth-direct-$$-${RANDOM}" --rm -i --restart=Never --quiet \
    ${labels:+--labels="${labels}"} --image=curlimages/curl:8.17.0 -- sh -c \
    'sleep 8; code=$(curl -s -m 5 -o /dev/null -w "%{http_code}" -X POST -H "Content-Type: application/json" -H "x-user-id: pirate" -H "x-user-roles: WyJhZG1pbiJd" --data "{\"name\":\"\"}" http://catalog-service.collector/categories); echo "$code $?"' \
    2>/dev/null | tail -1
}
# Témoin : un pod portant les labels des proxys Envoy, dans leur namespace, passe (nom vide :
# 400 du service, rien n'est écrit).
control="$(direct_call envoy-gateway-system \
  'app.kubernetes.io/component=proxy,app.kubernetes.io/managed-by=envoy-gateway')"
# Tout autre pod est refusé (kube-router rejette : curl sort en 7, connexion refusée).
attacker="$(direct_call default)"
if [ "${control%% *}" != "000" ] && [ "${attacker}" = "000 7" ]; then
  passed=$((passed + 1))
  printf '  OK    %-58s témoin %s, autre pod refusé\n' "accès direct réservé aux proxys Envoy" "${control%% *}"
else
  failed=$((failed + 1))
  printf '  ÉCHEC %-58s témoin « %s », autre pod « %s »\n' "accès direct réservé aux proxys Envoy" "${control}" "${attacker}"
fi

echo
echo "Résultat : ${passed} réussi(s), ${failed} échec(s)"
[ "${failed}" -eq 0 ]
