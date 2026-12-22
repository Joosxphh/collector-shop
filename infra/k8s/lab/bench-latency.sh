#!/usr/bin/env bash
# Mesure de la latence ajoutée par Envoy Gateway et par la validation JWT (COL-29).
#
# Trois scénarios, même requête (PATCH idempotent d'une catégorie en admin -> 200), depuis
# un pod du cluster pour ne pas mesurer le load balancer de k3d :
#   A. direct      : pod -> Service catalog-service (en-têtes d'identité posés à la main) ;
#   B. gateway     : pod -> Envoy -> catalog-service, SecurityPolicy retirée (en-têtes à la main) ;
#   C. gateway+JWT : pod -> Envoy (validation JWT, claimToHeaders) -> catalog-service.
# B - A = coût de la gateway ; C - B = coût de la validation JWT.
#
# ATTENTION : pendant le scénario B, la route protégée est ouverte sans authentification ;
# la SecurityPolicy est réappliquée à la fin (y compris en cas d'erreur).
#
# Usage : infra/k8s/lab/bench-latency.sh [requêtes par série] [séries]
set -euo pipefail

REQUESTS="${1:-100}"
ROUNDS="${2:-3}"
WARMUP=20
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../../.." && pwd)"
NS_GW="envoy-gateway-system"
POD="bench-latency"
ADMIN_ROLES_B64="$(printf '["admin"]' | base64)"

ENVOY_SVC="$(kubectl -n "${NS_GW}" get svc \
  -l gateway.envoyproxy.io/owning-gateway-name=collector-gateway \
  -o jsonpath='{.items[0].metadata.name}')"
BENCH_CATEGORY="Bench latence"

cleanup() {
  kubectl apply -f "${SCRIPT_DIR}/securitypolicy-catalog.yaml" >/dev/null
  kubectl -n "${NS_GW}" delete pod "${POD}" --ignore-not-found --wait=false >/dev/null
}
trap cleanup EXIT

# Le pod porte les labels des proxys Envoy pour être admis par la NetworkPolicy du
# service (scénario A) ; tous les scénarios partent ainsi du même endroit.
kubectl -n "${NS_GW}" delete pod "${POD}" --ignore-not-found >/dev/null
kubectl -n "${NS_GW}" run "${POD}" --restart=Never --image=curlimages/curl:8.17.0 \
  --labels=app.kubernetes.io/component=proxy,app.kubernetes.io/managed-by=envoy-gateway \
  --command -- sleep 3600 >/dev/null
kubectl -n "${NS_GW}" wait pod/"${POD}" --for=condition=Ready --timeout=2m >/dev/null
sleep 8 # prise en compte de l'IP du pod par la NetworkPolicy

# series <n> <url> [en-têtes...] : n requêtes sur une même connexion keep-alive,
# une durée totale (en secondes) par ligne.
series() {
  local n="$1" url="$2"
  shift 2
  local urls=()
  # Un -o par URL : sinon seul le premier corps de réponse est écarté.
  for _ in $(seq 1 "${n}"); do urls+=(-o /dev/null "${url}"); done
  kubectl -n "${NS_GW}" exec "${POD}" -- curl -s -w '%{http_code} %{time_total}\n' \
    -X PATCH -H 'Content-Type: application/json' --data "{\"name\":\"${BENCH_CATEGORY}\"}" \
    "$@" "${urls[@]}"
}

# measure <libellé> <url> [en-têtes...] : préchauffage puis ROUNDS séries de REQUESTS.
measure() {
  local label="$1"
  shift
  series "${WARMUP}" "$@" >/dev/null
  for round in $(seq 1 "${ROUNDS}"); do
    series "${REQUESTS}" "$@" | awk -v label="${label}" -v round="${round}" '
      $1 != "200" { errors++ }
      { t[NR] = $2 * 1000; sum += t[NR] }
      END {
        n = asort(t)
        p50 = t[int(n * 0.50 + 0.5)]; p95 = t[int(n * 0.95 + 0.5)]
        printf "%-12s série %d  n=%d  moyenne=%.2f ms  p50=%.2f ms  p95=%.2f ms  max=%.2f ms  non-200=%d\n",
          label, round, n, sum / n, p50, p95, t[n], errors
      }'
  done
}

IDENTITY=(-H 'x-user-id: bench' -H "x-user-roles: ${ADMIN_ROLES_B64}")

# Trafic interne au cluster du labo, sans TLS (le listener HTTPS viendra avec le TLS, voir
# gateway.yaml) : les URL http ci-dessous sont marquées NOSONAR pour cette raison.
CREATE_ARGS=(-s -o /dev/null -X POST "${IDENTITY[@]}" -H 'Content-Type: application/json'
  --data "{\"name\":\"${BENCH_CATEGORY}\"}")

# Catégorie mesurée : créée au premier passage (409 ensuite), puis retrouvée par son nom.
kubectl -n "${NS_GW}" exec "${POD}" -- curl "${CREATE_ARGS[@]}" http://catalog-service.collector/categories # NOSONAR labo sans TLS
CATEGORY_ID="$(kubectl -n "${NS_GW}" exec "${POD}" -- curl -s http://catalog-service.collector/categories | # NOSONAR labo sans TLS
  jq -r --arg name "${BENCH_CATEGORY}" '.[] | select(.name == $name) | .id')"
DIRECT_URL="http://catalog-service.collector/categories/${CATEGORY_ID}"
GATEWAY_URL="http://${ENVOY_SVC}.${NS_GW}/api/catalog/categories/${CATEGORY_ID}"
TOKEN="$("${REPO_ROOT}/infra/keycloak/get-token.sh" admin)"

echo "Envoy : ${ENVOY_SVC} ; ${REQUESTS} requêtes x ${ROUNDS} séries, keep-alive, après ${WARMUP} de préchauffage"
measure "A direct" "${DIRECT_URL}" "${IDENTITY[@]}" # NOSONAR labo sans TLS
measure "C gw+JWT" "${GATEWAY_URL}" -H "Authorization: Bearer ${TOKEN}" # NOSONAR labo sans TLS

kubectl delete -f "${SCRIPT_DIR}/securitypolicy-catalog.yaml" >/dev/null
# Attendre que la route ne soit plus protégée (200 sans jeton).
for _ in $(seq 1 30); do
  [[ "$(series 1 "${GATEWAY_URL}" "${IDENTITY[@]}" | cut -d' ' -f1)" == "200" ]] && break # NOSONAR labo sans TLS
  sleep 1
done
measure "B gateway" "${GATEWAY_URL}" "${IDENTITY[@]}" # NOSONAR labo sans TLS
