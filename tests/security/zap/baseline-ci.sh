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

# Sans -silent, zap-baseline.py met à jour ses extensions en ligne à chaque démarrage, et le scan
# dépend du réseau. Il installait aussi
# pscanrulesBeta, absente de l'image et nécessaire à la règle 10063 (en FAIL dans rules.tsv) : elle
# est donc versionnée ici, à version fixe.
addon="pscanrulesBeta-beta-50.zap"

# Réseau de l'hôte : l'application et Keycloak y écoutent sur localhost.
# Avec -I : 0 sans règle en échec, 1 avec, 3 si le scan n'a pas pu aboutir. zap-baseline.py masque la
# cause d'un code 3 : le journal de ZAP est alors gardé avec les rapports (zap-essai-<n>.log).
scan() {
  # shellcheck disable=SC2016 # développé dans le conteneur
  docker run --rm --network host -v "${reports}:/zap/wrk:rw" \
    -v "${here}/addons/${addon}:/zap/plugin/${addon}:ro" "${image}" \
    sh -c 'log="$1"; shift; code=0; zap-baseline.py "$@" || code=$?
      if [ "${code}" -eq 3 ]; then cp "${HOME}/.ZAP/zap.log" "/zap/wrk/${log}"; fi
      exit "${code}"' scan "zap-essai-$1.log" \
    -t "${target}" -m 2 -c rules.tsv -I -z "-silent" -J zap-baseline.json -r zap-baseline.html
}

# ZAP s'arrête parfois au démarrage (code 3, « Failed to access summary file »), pour une raison
# encore inconnue : nouvel essai dans ce seul cas. Une règle en échec (code 1) n'est pas rejouée.
for attempt in 1 2 3; do
  status=0
  scan "${attempt}" || status=$?
  if ((status != 3)); then
    break
  fi
  echo "ZAP n'a pas abouti (essai ${attempt} sur 3)" >&2
done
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
