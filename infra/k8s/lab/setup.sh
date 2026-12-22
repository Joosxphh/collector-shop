#!/usr/bin/env bash
# Recrée de zéro le labo COL-29 : cluster k3d, Gateway API, Envoy Gateway,
# catalog-service exposé sur http://localhost:8080/api/catalog.
#
# Usage : infra/k8s/lab/setup.sh
# Prérequis : docker, k3d (v5), kubectl, helm (v3.8+ pour les charts OCI), curl, et
# l'infrastructure de développement démarrée (pnpm infra:up : PostgreSQL, RabbitMQ, Keycloak).
set -euo pipefail

CLUSTER_NAME="collector-lab"
ENVOY_GATEWAY_VERSION="v1.10.1"
IMAGE="collector/catalog-service:dev"
HTTP_PORT="8080"
HTTPS_PORT="8443"
KEYCLOAK_PORT="${KEYCLOAK_PORT:-8180}"
POSTGRES_PORT="${POSTGRES_PORT:-5433}"
RABBITMQ_PORT="${RABBITMQ_PORT:-5673}"
RELAY_IMAGE="alpine/socat:1.8.0.3"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../../.." && pwd)"
CONTEXT="k3d-${CLUSTER_NAME}"

log() { printf '\n==> %s\n' "$*"; }

for cmd in docker k3d kubectl helm curl; do
  command -v "$cmd" >/dev/null || { echo "Commande manquante : $cmd" >&2; exit 1; }
done

log "Suppression de l'éventuel cluster ${CLUSTER_NAME}"
k3d cluster delete "${CLUSTER_NAME}" 2>/dev/null || true

log "Création du cluster ${CLUSTER_NAME} (sans Traefik)"
# Le nœud partage le disque du poste : au-delà de 85 % d'occupation, le kubelet supprimerait les
# images inutilisées, y compris celles importées à la main (introuvables sur un registre).
k3d cluster create "${CLUSTER_NAME}" \
  --servers 1 \
  --k3s-arg "--disable=traefik@server:0" \
  --k3s-arg "--kubelet-arg=image-gc-high-threshold=100@server:0" \
  --k3s-arg "--kubelet-arg=image-gc-low-threshold=99@server:0" \
  --k3s-arg "--kubelet-arg=eviction-hard=imagefs.available<1%,nodefs.available<1%@server:0" \
  -p "127.0.0.1:${HTTP_PORT}:80@loadbalancer" \
  -p "127.0.0.1:${HTTPS_PORT}:443@loadbalancer" \
  --wait
kubectl config use-context "${CONTEXT}"

log "Relais host.k3d.internal -> services de docker compose (Keycloak, PostgreSQL, RabbitMQ)"
# Keycloak, PostgreSQL et RabbitMQ (docker compose) ne sont publiés que sur 127.0.0.1 de l'hôte.
# Depuis le cluster, host.k3d.internal pointe vers la passerelle du réseau Docker de k3d :
# on y ouvre un relais TCP par service, lié à cette seule adresse, sans rien exposer sur
# le réseau local.
K3D_GATEWAY_IP="$(docker network inspect "k3d-${CLUSTER_NAME}" --format '{{(index .IPAM.Config 0).Gateway}}')"
# relay <nom> <port> : host.k3d.internal:<port> -> 127.0.0.1:<port>
relay() {
  local name="${CLUSTER_NAME}-$1-relay" port="$2"
  docker rm -f "${name}" >/dev/null 2>&1 || true
  docker run -d --name "${name}" --network host --restart unless-stopped \
    "${RELAY_IMAGE}" \
    "TCP-LISTEN:${port},bind=${K3D_GATEWAY_IP},fork,reuseaddr" \
    "TCP:127.0.0.1:${port}" >/dev/null
  echo "${name} : ${K3D_GATEWAY_IP}:${port} -> 127.0.0.1:${port}"
}
relay keycloak "${KEYCLOAK_PORT}"
relay postgres "${POSTGRES_PORT}"
relay rabbitmq "${RABBITMQ_PORT}"

log "Construction et import de l'image ${IMAGE}"
docker build -f "${REPO_ROOT}/apps/catalog-service/Dockerfile" -t "${IMAGE}" "${REPO_ROOT}"
k3d image import "${IMAGE}" -c "${CLUSTER_NAME}"

log "CRD Gateway API (canal standard) et Envoy Gateway ${ENVOY_GATEWAY_VERSION}"
# Chart CRD séparé : « helm template | kubectl apply --server-side » est la
# procédure officielle (CRD trop volumineux pour helm install, helm/helm#12277).
# Le chart est d'abord téléchargé : avec un chart OCI, Helm 4 écrit
# « Pulled: … / Digest: … » sur stdout, ce qui corrompt le flux YAML.
CHART_DIR="$(mktemp -d)"
trap 'rm -rf "${CHART_DIR}"' EXIT
helm pull oci://docker.io/envoyproxy/gateway-crds-helm \
  --version "${ENVOY_GATEWAY_VERSION}" -d "${CHART_DIR}"
helm template eg-crds "${CHART_DIR}"/gateway-crds-helm-*.tgz \
  --set crds.gatewayAPI.enabled=true \
  --set crds.gatewayAPI.channel=standard \
  --set crds.envoyGateway.enabled=true \
  | kubectl apply --server-side -f -

log "Installation d'Envoy Gateway ${ENVOY_GATEWAY_VERSION}"
helm install eg oci://docker.io/envoyproxy/gateway-helm \
  --version "${ENVOY_GATEWAY_VERSION}" \
  -n envoy-gateway-system --create-namespace \
  --set crds.enabled=false \
  --wait
kubectl wait --timeout=5m -n envoy-gateway-system deployment/envoy-gateway --for=condition=Available

log "Secret catalog-service (URL de connexion lues dans .env, jamais versionnées)"
# Identifiants de développement de docker compose : .env, ou .env.example à défaut.
ENV_FILE="${REPO_ROOT}/.env"
[[ -f "${ENV_FILE}" ]] || ENV_FILE="${REPO_ROOT}/.env.example"
# env_value <nom> : valeur de la variable dans ENV_FILE (dernière occurrence, sans guillemets).
env_value() {
  sed -n "s/^$1=//p" "${ENV_FILE}" | tail -n 1 | sed -E "s/^([\"'])(.*)\1$/\2/"
}
# Depuis le cluster, les services de docker compose sont joints via host.k3d.internal.
to_cluster() { printf '%s' "$1" | sed -E 's/@(localhost|127\.0\.0\.1):/@host.k3d.internal:/'; }
DATABASE_URL="$(to_cluster "$(env_value CATALOG_DATABASE_URL)")"
AMQP_URL="$(to_cluster "$(env_value RABBITMQ_URL)")"
AMQP_EXCHANGE="$(env_value RABBITMQ_EXCHANGE)"
KEYCLOAK_SECRET="$(env_value KEYCLOAK_CATALOG_CLIENT_SECRET)"
if [[ -z "${DATABASE_URL}" || -z "${AMQP_URL}" ]]; then
  echo "CATALOG_DATABASE_URL et RABBITMQ_URL doivent être définies dans ${ENV_FILE}" >&2
  exit 1
fi
# Fichier temporaire (supprimé avec CHART_DIR par le trap) plutôt que --from-literal :
# les valeurs n'apparaissent pas dans la liste des processus.
SECRET_ENV="${CHART_DIR}/catalog-service.env"
(
  umask 077
  printf 'CATALOG_DATABASE_URL=%s\nRABBITMQ_URL=%s\nRABBITMQ_EXCHANGE=%s\n' \
    "${DATABASE_URL}" "${AMQP_URL}" "${AMQP_EXCHANGE:-collector.events}" >"${SECRET_ENV}"
  # Client de service Keycloak (US-02) ; sans lui, POST /sellers/me répond 503.
  if [[ -n "${KEYCLOAK_SECRET}" ]]; then
    printf 'KEYCLOAK_CATALOG_CLIENT_SECRET=%s\n' "${KEYCLOAK_SECRET}" >>"${SECRET_ENV}"
  fi
)
kubectl apply -f "${SCRIPT_DIR}/namespace.yaml"
kubectl -n collector create secret generic catalog-service --from-env-file="${SECRET_ENV}" \
  --dry-run=client -o yaml | kubectl apply -f -

log "Déploiement des manifestes du labo"
kubectl apply -k "${SCRIPT_DIR}"
kubectl -n collector rollout status deployment/catalog-service --timeout=3m
kubectl -n collector wait gateway/collector-gateway --for=condition=Programmed --timeout=3m

log "Vérification : Keycloak joignable depuis le cluster (host.k3d.internal:${KEYCLOAK_PORT})"
# Non bloquant : Keycloak est démarré à part (pnpm infra:up).
# Pas de « kubectl run -i » : si le conteneur se termine avant que kubectl s'y attache,
# la sortie est perdue. On attend la fin du pod puis on lit ses journaux.
kubectl delete pod keycloak-check --ignore-not-found >/dev/null
# Relais du poste de développement, sans TLS : URL http marquées NOSONAR pour cette raison.
KEYCLOAK_CHECK_URL="http://host.k3d.internal:${KEYCLOAK_PORT}/realms/collector/.well-known/openid-configuration" # NOSONAR labo sans TLS
kubectl run keycloak-check --restart=Never --image=curlimages/curl:8.17.0 -- curl -sf -m 5 "${KEYCLOAK_CHECK_URL}" >/dev/null # NOSONAR labo sans TLS
kubectl wait pod/keycloak-check --for=jsonpath='{.status.phase}'=Succeeded --timeout=60s >/dev/null 2>&1 || true
issuer="$(kubectl logs keycloak-check 2>/dev/null | grep -o '"issuer":"[^"]*"' || true)"
kubectl delete pod keycloak-check --wait=false >/dev/null
if [ -n "${issuer}" ]; then
  echo "${issuer} (attendu : http://localhost:${KEYCLOAK_PORT}/realms/collector)"
else
  echo "ATTENTION : Keycloak injoignable depuis le cluster. Lancer « pnpm infra:up » puis relancer ce script." >&2
fi

log "Vérification : GET http://localhost:${HTTP_PORT}/api/catalog/health"
# Le proxy Envoy et le svclb de k3s peuvent mettre quelques secondes à répondre.
for i in $(seq 1 30); do
  code="$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:${HTTP_PORT}/api/catalog/health" || true)"
  if [ "${code}" = "200" ]; then
    curl -s "http://localhost:${HTTP_PORT}/api/catalog/health"; echo
    log "OK : catalog-service répond via Envoy Gateway"
    echo "Tests d'authentification : ${SCRIPT_DIR}/test-auth.sh"
    exit 0
  fi
  sleep 2
done
echo "Échec : dernier code HTTP ${code}" >&2
exit 1
