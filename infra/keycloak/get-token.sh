#!/usr/bin/env bash
# TESTS UNIQUEMENT : obtient un jeton d'accès d'un utilisateur de test du realm "collector"
# via le client "collector-tests" (grant "password", déconseillé hors tests).
#
# Usage : infra/keycloak/get-token.sh <acheteur|vendeur|admin> [--decode]
#   sans option : affiche le jeton brut (pour curl -H "Authorization: Bearer ...")
#   --decode    : affiche le contenu (payload) du jeton, sans vérifier la signature
set -euo pipefail

USERNAME="${1:?Usage : $0 <acheteur|vendeur|admin> [--decode]}"
PASSWORD="${PASSWORD:-${USERNAME}}"
KEYCLOAK_URL="${KEYCLOAK_URL:-http://localhost:8180}"

response="$(curl -s \
  -d client_id=collector-tests \
  -d grant_type=password \
  --data-urlencode "username=${USERNAME}" \
  --data-urlencode "password=${PASSWORD}" \
  "${KEYCLOAK_URL}/realms/collector/protocol/openid-connect/token")"

token="$(jq -r '.access_token // empty' <<<"${response}")"
if [ -z "${token}" ]; then
  echo "Échec : ${response}" >&2
  exit 1
fi

if [ "${2:-}" = "--decode" ]; then
  payload="$(cut -d. -f2 <<<"${token}" | tr '_-' '/+')"
  while [ $(( ${#payload} % 4 )) -ne 0 ]; do payload="${payload}="; done
  base64 -d <<<"${payload}" | jq .
else
  echo "${token}"
fi
