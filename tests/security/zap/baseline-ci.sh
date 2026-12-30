#!/usr/bin/env bash
# Scan OWASP ZAP baseline (passif) de la CI, contre la pile de bout en bout démarrée par
# Playwright (apps/web/playwright.zap.config.ts). Documentation : docs/security/zap.md.
#
# Usage : tests/security/zap/baseline-ci.sh <URL de l'application> <dossier des rapports>
# Échec : une règle en FAIL dans rules.tsv, ou une alerte de risque High, quelle qu'elle soit.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
target="${1:?Usage : $0 <URL> <dossier des rapports>}"
reports="${2:?Usage : $0 <URL> <dossier des rapports>}"
image="ghcr.io/zaproxy/zaproxy:2.17.1@sha256:d0fa70b1d435b883ed66ab97f8b50a5406dc75e9fbaeef80a8884293c8f9437c"

mkdir -p "${reports}"
chmod 777 "${reports}"
cp "${here}/rules.tsv" "${reports}/rules.tsv"

# Sans -silent, zap-baseline.py met à jour ses extensions en ligne à chaque démarrage : une panne du
# réseau faisait échouer le scan (code 3, « Failed to access summary file »). Il installait aussi
# pscanrulesBeta, absente de l'image et nécessaire à la règle 10063 (en FAIL dans rules.tsv) : elle
# est donc versionnée ici, à version fixe.
addon="pscanrulesBeta-beta-50.zap"

# Réseau de l'hôte : l'application et Keycloak y écoutent sur localhost.
status=0
docker run --rm --network host -v "${reports}:/zap/wrk:rw" \
  -v "${here}/addons/${addon}:/zap/plugin/${addon}:ro" "${image}" \
  zap-baseline.py -t "${target}" -m 2 -c rules.tsv -I -z "-silent" \
  -J zap-baseline.json -r zap-baseline.html || status=$?
# Avec -I : 0 sans règle en échec, 1 avec, 3 si le scan n'a pas pu aboutir.
if ((status != 0)); then
  echo "Scan ZAP en échec (code ${status}) : voir zap-baseline.html" >&2
  exit 1
fi

high="$(jq -r '.site[].alerts[] | select(.riskcode == "3") | "\(.pluginid) \(.alert)"' \
  "${reports}/zap-baseline.json")"
if [[ -n "${high}" ]]; then
  printf 'Alertes de risque High :\n%s\n' "${high}" >&2
  exit 1
fi
echo "Scan ZAP : aucune alerte High, aucune règle en échec."
