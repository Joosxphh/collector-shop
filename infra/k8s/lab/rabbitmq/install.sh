#!/usr/bin/env bash
# Installe RabbitMQ (Cluster Operator, 3 nœuds) dans le labo collector-lab et y branche
# catalog-service, moderation-service (COL-30) et notification-service (COL-18). Idempotent : peut être relancé.
#
# Prérequis : labo créé par ../setup.sh et infrastructure de développement démarrée
# (pnpm infra:up : PostgreSQL, Keycloak et Mailpit).
# Usage : infra/k8s/lab/rabbitmq/install.sh
set -euo pipefail
# shellcheck source=infra/k8s/lab/rabbitmq/lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

CERT_MANAGER_VERSION="v1.21.4"
CERT_MANAGER_SHA256="f991562a22be0eebbcc6d77da3cb12ae600648774a193f36233ecbeeff230e41"
OPERATOR_VERSION="v2.23.3"
OPERATOR_SHA256="3ccd8a7c8a7f319ff21c444f3599829242f3cc1c18ae2dedea170cfcefeb8681"
# Port SMTP vu du cluster (SMTP_PORT de notification-service.yaml).
SMTP_RELAY_PORT=1026

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "${TMP_DIR}"' EXIT

kubectl --context "${CONTEXT}" get namespace "${NS}" >/dev/null ||
  fail "labo absent : lancer d'abord infra/k8s/lab/setup.sh"

# apply_release <url> <sha256> : télécharge un manifeste, vérifie son empreinte, l'applique.
apply_release() {
  local url="$1" sha256="$2" file="${TMP_DIR}/manifest.yaml"
  curl -fsSL "${url}" -o "${file}"
  echo "${sha256}  ${file}" | sha256sum --check --quiet
  kubectl --context "${CONTEXT}" apply --server-side --force-conflicts -f "${file}" >/dev/null
}

log "cert-manager ${CERT_MANAGER_VERSION} (requis par l'opérateur depuis la version 2.20)"
apply_release "https://github.com/cert-manager/cert-manager/releases/download/${CERT_MANAGER_VERSION}/cert-manager.yaml" \
  "${CERT_MANAGER_SHA256}"
kubectl --context "${CONTEXT}" -n cert-manager wait deployment --all --for=condition=Available --timeout=5m

log "RabbitMQ Cluster Operator ${OPERATOR_VERSION}"
# Le webhook de cert-manager peut refuser les premiers certificats : nouvel essai.
for attempt in 1 2 3 4 5 6; do
  apply_release "https://github.com/rabbitmq/cluster-operator/releases/download/${OPERATOR_VERSION}/cluster-operator.yml" \
    "${OPERATOR_SHA256}" && break
  [[ "${attempt}" -lt 6 ]] || fail "installation de l'opérateur impossible"
  sleep 5
done
kubectl --context "${CONTEXT}" -n rabbitmq-system wait deployment/rabbitmq-cluster-operator \
  --for=condition=Available --timeout=5m

log "Cluster RabbitMQ à 3 nœuds"
for attempt in 1 2 3 4 5 6; do
  k apply -f "${LAB_DIR}/rabbitmq-cluster.yaml" && break
  [[ "${attempt}" -lt 6 ]] || fail "création du cluster RabbitMQ impossible"
  sleep 5
done
k wait "rabbitmqcluster/${RMQ}" --for=condition=AllReplicasReady --timeout=10m

log "Base ${LAB_DB} (PostgreSQL de docker compose), distincte de la base de développement"
if [[ "$(pg -d postgres -qAtX -c "SELECT 1 FROM pg_database WHERE datname = '${LAB_DB}'")" != "1" ]]; then
  pg -d postgres -qX -c "CREATE DATABASE ${LAB_DB}"
fi
sql "CREATE SCHEMA IF NOT EXISTS catalog AUTHORIZATION catalog_user;
     CREATE SCHEMA IF NOT EXISTS moderation AUTHORIZATION moderation_user;
     CREATE SCHEMA IF NOT EXISTS notification AUTHORIZATION notification_user;" 2>/dev/null

log "Secrets de connexion à ${LAB_DB} (lus dans .env, jamais versionnés)"
ENV_FILE="${REPO_ROOT}/.env"
[[ -f "${ENV_FILE}" ]] || ENV_FILE="${REPO_ROOT}/.env.example"
# lab_secret <nom du Secret> <variable> : URL de .env, vue du cluster et sur la base du labo.
lab_secret() {
  local name="$1" variable="$2" url
  url="$(sed -n "s/^${variable}=//p" "${ENV_FILE}" | tail -n 1 | tr -d "\"'" |
    sed -E "s#@(localhost|127\.0\.0\.1):([0-9]+)/[^?]*#@host.k3d.internal:\2/${LAB_DB}#")"
  [[ -n "${url}" ]] || fail "${variable} absente de ${ENV_FILE}"
  (umask 077 && printf '%s=%s\n' "${variable}" "${url}" >"${TMP_DIR}/${name}.env")
  k create secret generic "${name}" --from-env-file="${TMP_DIR}/${name}.env" \
    --dry-run=client -o yaml | k apply -f -
}
lab_secret catalog-service-lab CATALOG_DATABASE_URL
lab_secret moderation-service MODERATION_DATABASE_URL
lab_secret notification-service NOTIFICATION_DATABASE_URL

log "Relais host.k3d.internal:${SMTP_RELAY_PORT} -> Mailpit (docker compose)"
# Même principe que les relais de setup.sh : lié à la seule passerelle du réseau de k3d.
gateway_ip="$(docker network inspect k3d-collector-lab --format '{{(index .IPAM.Config 0).Gateway}}')"
docker rm -f collector-lab-mailpit-relay >/dev/null 2>&1 || true
docker run -d --name collector-lab-mailpit-relay --network host --restart unless-stopped \
  alpine/socat:1.8.0.3 \
  "TCP-LISTEN:${SMTP_RELAY_PORT},bind=${gateway_ip},fork,reuseaddr" \
  "TCP:127.0.0.1:${MAILPIT_SMTP_PORT:-1026}" >/dev/null

log "Images des services"
SERVICES=(catalog-service moderation-service notification-service)
IMAGES=()
for service in "${SERVICES[@]}"; do
  docker build -q -f "${REPO_ROOT}/apps/${service}/Dockerfile" -t "collector/${service}:dev" "${REPO_ROOT}"
  IMAGES+=("collector/${service}:dev")
done
k3d image import "${IMAGES[@]}" -c collector-lab

log "Déploiement des services et des routes de notification-service"
k apply -f "${LAB_DIR}/../catalog-service.yaml" -f "${LAB_DIR}/moderation-service.yaml" \
  -f "${LAB_DIR}/notification-service.yaml" -f "${LAB_DIR}/httproute-notification.yaml" \
  -f "${LAB_DIR}/securitypolicy-notification.yaml"
k patch deployment catalog-service --patch-file "${LAB_DIR}/catalog-service.patch.yaml"
# Les images gardent la même étiquette : redémarrage pour prendre la dernière construite.
k rollout restart "${SERVICES[@]/#/deployment/}"
for service in "${SERVICES[@]}"; do
  k rollout status "deployment/${service}" --timeout=3m
done

log "Vérification : files quorum répliquées sur les 3 nœuds"
# catalog-service ne déclare moderation.articles qu'à son premier envoi, moderation-service au
# démarrage ; les sondes répondent avant la fin de la connexion à RabbitMQ.
for queue in "${QUEUE}" "${DLQ}" "${RESULTS_QUEUE}" notification.published-articles \
  notification.price-changes; do
  for _ in $(seq 1 30); do
    online="$(queue_info "${queue}" | jq -r '.online | length')"
    [[ "${online}" == "3" ]] && break
    sleep 1
  done
  check "réplicas en ligne de ${queue}" 3 "${online:-0}"
done
finish
echo "Scénarios : ${LAB_DIR}/01-nominal.sh ... 05-duplicate.sh, 06-notifications.sh"
