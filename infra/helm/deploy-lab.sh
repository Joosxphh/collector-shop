#!/usr/bin/env bash
# Déploie le chart collector dans le labo k3d collector-lab (documentation : docs/deploiement.md).
# Idempotent : peut être relancé après chaque modification du code ou du chart.
#
#  1. répare l'entrée DNS host.k3d.internal (perdue par k3s au redémarrage du poste) ;
#  2. installe metrics-server s'il est absent (requis par les HPA) ;
#  3. prépare la base collector_lab et les Secrets (lus dans .env, jamais versionnés) ;
#  4. construit les quatre images et les importe dans le cluster ;
#  5. retire les ressources posées à la main par les labos COL-29 et COL-30 (kubectl apply) ;
#  6. installe ou met à jour la release Helm, puis vérifie les routes et les HPA.
#
# Prérequis : labo créé par infra/k8s/lab/setup.sh, RabbitMQ installé par
# infra/k8s/lab/rabbitmq/install.sh, pile de développement démarrée (pnpm infra:up).
# Usage : infra/helm/deploy-lab.sh            (SKIP_BUILD=1 : sans reconstruire les images)
set -euo pipefail

HELM_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=infra/k8s/lab/rabbitmq/lib.sh
source "${HELM_DIR}/../k8s/lab/rabbitmq/lib.sh"

CLUSTER_NAME="collector-lab"
NODE="k3d-${CLUSTER_NAME}-server-0"
RELEASE="collector"
CHART="${HELM_DIR}/collector"
SERVICES=(catalog-service moderation-service notification-service web)
# Chart officiel de metrics-server (application v0.9.0).
METRICS_SERVER_CHART_VERSION="3.14.0"
GATEWAY_URL="${GATEWAY_URL:-http://localhost:8080}"

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "${TMP_DIR}"' EXIT

for cmd in docker k3d kubectl helm curl jq openssl; do
  command -v "${cmd}" >/dev/null || fail "commande manquante : ${cmd}"
done
k get namespace "${NS}" >/dev/null 2>&1 || fail "labo absent : lancer d'abord infra/k8s/lab/setup.sh"
k get "rabbitmqcluster/${RMQ}" >/dev/null 2>&1 ||
  fail "RabbitMQ absent : lancer d'abord infra/k8s/lab/rabbitmq/install.sh"

log "Entrée DNS host.k3d.internal (CoreDNS)"
# k3d l'ajoute à la création du cluster ; k3s réécrit NodeHosts à chaque redémarrage du nœud et
# la perd : les services ne joignent plus PostgreSQL, Keycloak ni Mailpit (EAI_AGAIN).
gateway_ip="$(docker network inspect "k3d-${CLUSTER_NAME}" --format '{{(index .IPAM.Config 0).Gateway}}')"
node_hosts="$(kubectl --context "${CONTEXT}" -n kube-system get configmap coredns -o jsonpath='{.data.NodeHosts}')"
if grep -q "^${gateway_ip} host.k3d.internal$" <<<"${node_hosts}"; then
  echo "présente : ${gateway_ip} host.k3d.internal"
else
  node_hosts="$(grep -v ' host.k3d.internal$' <<<"${node_hosts}" || true)"
  node_hosts="$(printf '%s\n%s host.k3d.internal\n' "${node_hosts}" "${gateway_ip}")"
  kubectl --context "${CONTEXT}" -n kube-system patch configmap coredns --type merge \
    -p "$(jq -n --arg hosts "${node_hosts}" '{data: {NodeHosts: $hosts}}')" >/dev/null
  echo "rétablie : ${gateway_ip} host.k3d.internal (prise en compte par CoreDNS en 15 s environ)"
fi

log "metrics-server (source des métriques CPU des HPA)"
# k3s l'installe par défaut ; un cluster créé avec --disable=metrics-server ne l'a pas.
if kubectl --context "${CONTEXT}" get apiservice v1beta1.metrics.k8s.io >/dev/null 2>&1; then
  echo "déjà installé"
else
  # Les certificats du kubelet de k3d ne sont pas signés par l'autorité du cluster.
  helm upgrade --install metrics-server metrics-server \
    --repo https://kubernetes-sigs.github.io/metrics-server/ \
    --version "${METRICS_SERVER_CHART_VERSION}" \
    --kube-context "${CONTEXT}" -n kube-system \
    --set 'args={--kubelet-insecure-tls}' --wait
fi
kubectl --context "${CONTEXT}" wait apiservice/v1beta1.metrics.k8s.io --for=condition=Available --timeout=2m

log "Base ${LAB_DB} (PostgreSQL de docker compose), distincte de la base de développement"
if [[ "$(pg -d postgres -qAtX -c "SELECT 1 FROM pg_database WHERE datname = '${LAB_DB}'")" != "1" ]]; then
  pg -d postgres -qX -c "CREATE DATABASE ${LAB_DB}"
fi
sql "CREATE SCHEMA IF NOT EXISTS catalog AUTHORIZATION catalog_user;
     CREATE SCHEMA IF NOT EXISTS moderation AUTHORIZATION moderation_user;
     CREATE SCHEMA IF NOT EXISTS notification AUTHORIZATION notification_user;" 2>/dev/null

log "Secrets (lus dans .env, jamais versionnés)"
ENV_FILE="${REPO_ROOT}/.env"
[[ -f "${ENV_FILE}" ]] || ENV_FILE="${REPO_ROOT}/.env.example"
env_value() { sed -n "s/^$1=//p" "${ENV_FILE}" | tail -n 1 | tr -d "\"'"; }
# apply_secret <nom> : Secret créé depuis le fichier ${TMP_DIR}/<nom>.env (hors de la liste
# des processus, contrairement à --from-literal).
apply_secret() {
  k create secret generic "$1" --from-env-file="${TMP_DIR}/$1.env" --dry-run=client -o yaml |
    k apply -f - >/dev/null
  echo "Secret $1"
}
# db_secret <nom du Secret> <variable> : URL de .env, vue du cluster, sur la base du labo.
db_secret() {
  local name="$1" variable="$2" url
  url="$(env_value "${variable}" |
    sed -E "s#@(localhost|127\.0\.0\.1):([0-9]+)/[^?]*#@host.k3d.internal:\2/${LAB_DB}#")"
  [[ -n "${url}" ]] || fail "${variable} absente de ${ENV_FILE}"
  (umask 077 && printf '%s=%s\n' "${variable}" "${url}" >"${TMP_DIR}/${name}.env")
  apply_secret "${name}"
}
db_secret catalog-service-lab CATALOG_DATABASE_URL
db_secret moderation-service MODERATION_DATABASE_URL
db_secret notification-service NOTIFICATION_DATABASE_URL
# Client de service Keycloak de catalog-service (US-02), créé par setup.sh s'il existe déjà.
if ! k get secret catalog-service >/dev/null 2>&1; then
  (umask 077 && printf 'KEYCLOAK_CATALOG_CLIENT_SECRET=%s\n' \
    "$(env_value KEYCLOAK_CATALOG_CLIENT_SECRET)" >"${TMP_DIR}/catalog-service.env")
  apply_secret catalog-service
fi
# Clé des cookies de session de web : aléatoire, conservée d'un déploiement à l'autre (la
# changer déconnecte tout le monde).
if ! k get secret web >/dev/null 2>&1; then
  (umask 077 && printf 'SESSION_SECRET=%s\n' "$(openssl rand -hex 32)" >"${TMP_DIR}/web.env")
  apply_secret web
fi

# Empreinte de chaque image, posée en annotation des pods : un pod n'est remplacé que si son
# image a changé (l'étiquette dev, elle, ne change jamais).
HELM_ARGS=()
if [[ "${SKIP_BUILD:-0}" != "1" ]]; then
  log "Images des quatre applications"
  images=()
  for service in "${SERVICES[@]}"; do
    docker build -q -f "${REPO_ROOT}/apps/${service}/Dockerfile" -t "collector/${service}:dev" "${REPO_ROOT}"
    images+=("collector/${service}:dev")
  done
  k3d image import "${images[@]}" -c "${CLUSTER_NAME}"
  # Cache de build : l'espace disque du poste est compté.
  docker builder prune -f >/dev/null
fi
for service in "${SERVICES[@]}"; do
  image_id="$(docker image inspect "collector/${service}:dev" --format '{{.Id}}' 2>/dev/null)" ||
    fail "image collector/${service}:dev absente : relancer sans SKIP_BUILD"
  HELM_ARGS+=(--set-string "services.${service}.podAnnotations.collector\\.shop/image-id=${image_id#sha256:}")
done

log "Retrait des ressources des labos COL-29 et COL-30 (kubectl apply)"
# Le sélecteur d'un Deployment est immuable et Helm refuse d'écraser une ressource qu'il n'a
# pas créée : les ressources posées à la main sont supprimées (Secrets, RabbitMQ et données
# conservés). Les pods sont remplacés en quelques secondes.
legacy=(
  deployment/catalog-service deployment/moderation-service deployment/notification-service
  service/catalog-service service/notification-service
  networkpolicy/catalog-service-from-gateway-only networkpolicy/moderation-service-no-ingress
  networkpolicy/notification-service-from-gateway-only
  httproute/catalog-service-public httproute/catalog-service
  httproute/notification-service-public httproute/notification-service
  securitypolicy/catalog-service-jwt securitypolicy/notification-service-jwt
  gateway/collector-gateway
)
for resource in "${legacy[@]}"; do
  managed_by="$(k get "${resource}" -o jsonpath='{.metadata.labels.app\.kubernetes\.io/managed-by}' 2>/dev/null)" ||
    continue
  if [[ "${managed_by}" != "Helm" ]]; then
    k delete "${resource}" --wait=false
  fi
done

log "Release Helm ${RELEASE} (values-lab.yaml)"
helm upgrade --install "${RELEASE}" "${CHART}" \
  --kube-context "${CONTEXT}" -n "${NS}" \
  -f "${CHART}/values-lab.yaml" "${HELM_ARGS[@]}" \
  --wait --timeout 6m
for service in "${SERVICES[@]}"; do
  k rollout status "deployment/${service}" --timeout=3m
done
k wait "gateway/collector-gateway" --for=condition=Programmed --timeout=3m

log "Nettoyage des images remplacées (hôte et nœud k3d)"
docker image prune -f >/dev/null
# Images sans étiquette du nœud : anciennes versions des images importées.
docker exec "${NODE}" sh -c \
  "crictl images | awk '\$2 == \"<none>\" { print \$3 }' | xargs -r crictl rmi" >/dev/null 2>&1 || true

log "Vérifications"
# Le proxy Envoy peut mettre quelques secondes à recevoir les routes.
# http_code <chemin> : code HTTP de la réponse de la gateway (000 si injoignable).
http_code() { curl -s -o /dev/null -m 5 -w '%{http_code}' "${GATEWAY_URL}$1" || true; }
for _ in $(seq 1 30); do
  [[ "$(http_code /api/catalog/health)" == "200" ]] && break
  sleep 2
done
check "GET /api/catalog/health (public)" 200 "$(http_code /api/catalog/health)"
check "GET /api/catalog/articles (public)" 200 "$(http_code /api/catalog/articles)"
check "GET /api/notification/health (public)" 200 "$(http_code /api/notification/health)"
check "GET /api/notification/notifications sans jeton" 401 "$(http_code /api/notification/notifications)"
check "GET / (application web)" 200 "$(http_code /)"

# Le HPA lit l'utilisation CPU des pods (metrics-server) : premier relevé en 1 minute au plus.
for service in "${SERVICES[@]}"; do
  cpu=""
  for _ in $(seq 1 45); do
    cpu="$(k get "hpa/${service}" -o jsonpath='{.status.currentMetrics[0].resource.current.averageUtilization}')"
    [[ -n "${cpu}" ]] && break
    sleep 2
  done
  check "HPA ${service} : utilisation CPU lue" oui "$([[ -n "${cpu}" ]] && echo oui || echo non)"
done
k get hpa
finish
