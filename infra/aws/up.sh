#!/usr/bin/env bash
# Crée l'environnement staging sur EKS (AWS Academy Learner Lab) et y déploie Collector.shop.
# Documentation : docs/deploiement-aws.md. Idempotent : peut être relancé.
#
#  1. VPC et cluster EKS (Terraform, infra/terraform/aws), kubeconfig (contexte collector-eks) ;
#  2. stockage local-path, metrics-server, Envoy Gateway, cert-manager, RabbitMQ Cluster
#     Operator ;
#  3. Gateway et son répartiteur de charge (NLB), certificat TLS de son nom DNS, signé par une
#     autorité auto-signée ;
#  4. PostgreSQL, RabbitMQ, Keycloak et Mailpit dans le namespace staging ;
#  5. chart collector avec les images GHCR (étiquette sha-<SHA court>), puis vérifications.
#
# Usage : infra/aws/up.sh     IMAGE_TAG=sha-<court> pour une autre version (défaut : develop)
# Prérequis : aws (session du Learner Lab), terraform, kubectl, helm, jq, openssl, envsubst,
# docker (vérification des images).
set -euo pipefail
# shellcheck source=infra/aws/lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

ENVOY_GATEWAY_VERSION="v1.10.1"
METRICS_SERVER_CHART_VERSION="3.14.0"
CERT_MANAGER_VERSION="v1.21.4"
CERT_MANAGER_SHA256="f991562a22be0eebbcc6d77da3cb12ae600648774a193f36233ecbeeff230e41"
RABBITMQ_OPERATOR_VERSION="v2.23.3"
RABBITMQ_OPERATOR_SHA256="3ccd8a7c8a7f319ff21c444f3599829242f3cc1c18ae2dedea170cfcefeb8681"
LOCAL_PATH_VERSION="v0.0.39"
LOCAL_PATH_SHA256="6e588dc255fea9799e13e5d34336fbd84fe1d9a9700acf61c6dd6138cc754103"
IMAGE_REGISTRY="ghcr.io/joosxphh/collector-shop"
APPS=(catalog-service moderation-service notification-service web)
CHART="${REPO_ROOT}/infra/helm/collector"

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "${TMP_DIR}"' EXIT

for cmd in aws terraform kubectl helm jq openssl envsubst docker curl; do
  command -v "${cmd}" >/dev/null || fail "commande manquante : ${cmd}"
done
require_aws_session
mkdir -p "${GEN_DIR}"

# Étiquette immuable du dernier commit de develop, publiée par .github/workflows/images.yml.
if [[ -z "${IMAGE_TAG:-}" ]]; then
  git -C "${REPO_ROOT}" fetch -q origin develop
  IMAGE_TAG="sha-$(git -C "${REPO_ROOT}" rev-parse --short=7 origin/develop)"
fi
log "Images ${IMAGE_REGISTRY}/<application>:${IMAGE_TAG} (paquets GHCR publics)"
for app in "${APPS[@]}"; do
  docker manifest inspect "${IMAGE_REGISTRY}/${app}:${IMAGE_TAG}" >/dev/null 2>&1 ||
    fail "${IMAGE_REGISTRY}/${app}:${IMAGE_TAG} introuvable sans authentification"
done
echo "les 4 images sont publiées et publiques"

log "VPC et cluster EKS (Terraform)"
# wait_for_nodes <node group> : attend que le nombre de nœuds voulu soit Ready (25 minutes au
# plus). Après un redémarrage de la session du Learner Lab, les nœuds arrêtés sont remplacés et
# les premiers lancements peuvent échouer (Client.InternalError : la clé KMS aws/ebs refuse
# kms:Decrypt le temps que son autorisation se propage) ; l'Auto Scaling Group retente seul,
# avec un délai croissant. La cause relevée par EKS est affichée pendant l'attente.
wait_for_nodes() {
  local node_group="$1" desired ready issue last_issue="" deadline=$((SECONDS + 1500))
  desired="$(aws eks describe-nodegroup --cluster-name "${CLUSTER_NAME}" --nodegroup-name "${node_group}" \
    --query 'nodegroup.scalingConfig.desiredSize' --output text)"
  while true; do
    ready="$(k get nodes --no-headers 2>/dev/null | awk '$2 == "Ready"' | wc -l)"
    ((ready >= desired)) && break
    ((SECONDS < deadline)) || fail "${ready}/${desired} nœuds prêts après 25 minutes (docs/deploiement-aws.md, limites)"
    issue="$(aws eks describe-nodegroup --cluster-name "${CLUSTER_NAME}" --nodegroup-name "${node_group}" \
      --query 'nodegroup.health.issues[0].[code,message]' --output text 2>/dev/null || true)"
    if [[ -n "${issue}" && "${issue}" != "None" && "${issue}" != "${last_issue}" ]]; then
      log "Node group dégradé, l'Auto Scaling Group retente : ${issue}"
      last_issue="${issue}"
    fi
    sleep 20
  done
  log "${ready}/${desired} nœuds prêts"
}

tf init -input=false >/dev/null
tf apply -input=false -auto-approve
CLUSTER_NAME="$(tf output -raw cluster_name)"
aws eks update-kubeconfig --region "${AWS_REGION}" --name "${CLUSTER_NAME}" --alias "${CONTEXT}" >/dev/null
wait_for_nodes "$(tf output -raw node_group_name)"

log "Stockage local-path (classe par défaut)"
# Le rôle des nœuds du Learner Lab n'a pas les droits EBS : pas de pilote EBS CSI. Les volumes
# sont des répertoires du disque des nœuds (docs/deploiement-aws.md, stockage).
# apply_release <url> <sha256> : télécharge un manifeste, vérifie son empreinte, l'applique.
apply_release() {
  local url="$1" sha256="$2" file="${TMP_DIR}/manifest.yaml"
  curl -fsSL "${url}" -o "${file}"
  echo "${sha256}  ${file}" | sha256sum --check --quiet
  k apply --server-side --force-conflicts -f "${file}" >/dev/null
}
apply_release "https://raw.githubusercontent.com/rancher/local-path-provisioner/${LOCAL_PATH_VERSION}/deploy/local-path-storage.yaml" \
  "${LOCAL_PATH_SHA256}"
k annotate storageclass local-path storageclass.kubernetes.io/is-default-class=true --overwrite >/dev/null
# Classe gp2 créée par EKS : elle exige le pilote EBS CSI, absent.
if k get storageclass gp2 >/dev/null 2>&1; then
  k annotate storageclass gp2 storageclass.kubernetes.io/is-default-class=false --overwrite >/dev/null
fi
k -n local-path-storage rollout status deployment/local-path-provisioner --timeout=3m

log "metrics-server (métriques CPU des HPA)"
helm upgrade --install metrics-server metrics-server \
  --repo https://kubernetes-sigs.github.io/metrics-server/ --version "${METRICS_SERVER_CHART_VERSION}" \
  --kube-context "${CONTEXT}" -n kube-system --wait

log "Gateway API et Envoy Gateway ${ENVOY_GATEWAY_VERSION}"
# Chart téléchargé d'abord : avec un chart OCI, helm template écrit aussi sur stdout.
helm pull oci://docker.io/envoyproxy/gateway-crds-helm --version "${ENVOY_GATEWAY_VERSION}" -d "${TMP_DIR}"
helm template eg-crds "${TMP_DIR}"/gateway-crds-helm-*.tgz \
  --set crds.gatewayAPI.enabled=true --set crds.gatewayAPI.channel=standard \
  --set crds.envoyGateway.enabled=true |
  k apply --server-side --force-conflicts -f - >/dev/null
helm upgrade --install eg oci://docker.io/envoyproxy/gateway-helm --version "${ENVOY_GATEWAY_VERSION}" \
  --kube-context "${CONTEXT}" -n envoy-gateway-system --create-namespace \
  --set crds.enabled=false --wait
k -n envoy-gateway-system wait deployment/envoy-gateway --for=condition=Available --timeout=5m

log "cert-manager ${CERT_MANAGER_VERSION}"
apply_release "https://github.com/cert-manager/cert-manager/releases/download/${CERT_MANAGER_VERSION}/cert-manager.yaml" \
  "${CERT_MANAGER_SHA256}"
k -n cert-manager wait deployment --all --for=condition=Available --timeout=5m

log "RabbitMQ Cluster Operator ${RABBITMQ_OPERATOR_VERSION}"
# Le webhook de cert-manager peut refuser les premiers certificats : nouvel essai.
retry 6 5 apply_release \
  "https://github.com/rabbitmq/cluster-operator/releases/download/${RABBITMQ_OPERATOR_VERSION}/cluster-operator.yml" \
  "${RABBITMQ_OPERATOR_SHA256}" || fail "installation de l'opérateur RabbitMQ impossible"
k -n rabbitmq-system wait deployment/rabbitmq-cluster-operator --for=condition=Available --timeout=5m

log "Namespace ${NS} et Secrets (générés une fois, jamais versionnés)"
k create namespace "${NS}" --dry-run=client -o yaml | k apply -f - >/dev/null
# Mots de passe aléatoires, conservés d'une exécution à l'autre dans platform-credentials.
CREDENTIAL_KEYS=(POSTGRES_PASSWORD CATALOG_DB_PASSWORD MODERATION_DB_PASSWORD NOTIFICATION_DB_PASSWORD
  KEYCLOAK_DB_PASSWORD KEYCLOAK_ADMIN_PASSWORD KEYCLOAK_CATALOG_CLIENT_SECRET SESSION_SECRET)
if ! k -n "${NS}" get secret platform-credentials >/dev/null 2>&1; then
  (
    umask 077
    for key in "${CREDENTIAL_KEYS[@]}"; do printf '%s=%s\n' "${key}" "$(openssl rand -hex 24)"; done
  ) >"${TMP_DIR}/platform.env"
  k -n "${NS}" create secret generic platform-credentials --from-env-file="${TMP_DIR}/platform.env" >/dev/null
fi
credential() { k -n "${NS}" get secret platform-credentials -o jsonpath="{.data.$1}" | base64 -d; }
# app_secret <nom> <VARIABLE=valeur>... : Secret d'une application (fichier, hors de la liste
# des processus).
app_secret() {
  local name="$1"
  shift
  (umask 077 && printf '%s\n' "$@" >"${TMP_DIR}/${name}.env")
  k -n "${NS}" create secret generic "${name}" --from-env-file="${TMP_DIR}/${name}.env" \
    --dry-run=client -o yaml | k apply -f - >/dev/null
  echo "Secret ${name}"
}
db_url() { printf 'postgresql://%s:%s@postgres.%s.svc.cluster.local:5432/collector?schema=%s' "$1_user" "$2" "${NS}" "$1"; }
app_secret catalog-service \
  "CATALOG_DATABASE_URL=$(db_url catalog "$(credential CATALOG_DB_PASSWORD)")" \
  "KEYCLOAK_CATALOG_CLIENT_SECRET=$(credential KEYCLOAK_CATALOG_CLIENT_SECRET)"
app_secret moderation-service "MODERATION_DATABASE_URL=$(db_url moderation "$(credential MODERATION_DB_PASSWORD)")"
app_secret notification-service "NOTIFICATION_DATABASE_URL=$(db_url notification "$(credential NOTIFICATION_DB_PASSWORD)")"
app_secret web "SESSION_SECRET=$(credential SESSION_SECRET)"

HELM_BASE=(--kube-context "${CONTEXT}" -n "${NS}" -f "${CHART}/values-staging.yaml" -f "${AWS_DIR}/values-eks.yaml"
  --set "image.tag=${IMAGE_TAG}")
public_host() {
  k -n envoy-gateway-system get service "${GATEWAY_SERVICE}" \
    -o jsonpath='{.status.loadBalancer.ingress[0].hostname}' 2>/dev/null || true
}

log "Gateway et répartiteur de charge (NLB)"
# Premier passage seulement : Gateway seule (sans applications ni TLS), pour connaître le nom
# DNS du répartiteur, dont dépendent le certificat, Keycloak et les adresses de web.
if [[ -z "$(public_host)" ]]; then
  gateway_only=(--set gateway.tls.enabled=false)
  for app in "${APPS[@]}"; do gateway_only+=(--set "services.${app}.enabled=false"); done
  helm upgrade --install "${RELEASE}" "${CHART}" "${HELM_BASE[@]}" "${gateway_only[@]}" --wait
fi
for _ in $(seq 1 60); do
  PUBLIC_HOST="$(public_host)"
  [[ -n "${PUBLIC_HOST}" ]] && break
  sleep 5
done
[[ -n "${PUBLIC_HOST:-}" ]] || fail "le répartiteur de charge n'a pas reçu de nom DNS"
export PUBLIC_HOST PUBLIC_URL="https://${PUBLIC_HOST}"
echo "${PUBLIC_URL}"

log "Certificat TLS de ${PUBLIC_HOST} (autorité auto-signée)"
# Seule cette variable est remplacée (liste littérale, volontairement entre apostrophes).
# shellcheck disable=SC2016
envsubst '${PUBLIC_HOST}' <"${AWS_DIR}/k8s/tls.yaml" | k apply -f - >/dev/null
k -n "${NS}" wait certificate/collector-staging-tls --for=condition=Ready --timeout=3m
k -n cert-manager get secret collector-ca -o jsonpath='{.data.ca\.crt}' | base64 -d >"${GEN_DIR}/ca.crt"
echo "autorité exportée : ${GEN_DIR}/ca.crt"

# Volumes local-path dont le nœud n'existe plus (nœuds remplacés après un redémarrage de la
# session du Learner Lab) : leurs données ont disparu avec le disque du nœud, et les pods qui
# les réclament resteraient en attente. Les PVC et PV sont supprimés pour être recréés vides ;
# PostgreSQL se réinitialise alors depuis le Secret platform-credentials.
purge_orphan_volumes() {
  local nodes pv node claim
  nodes=" $(k get nodes -o jsonpath='{.items[*].metadata.name}') "
  while read -r pv node claim; do
    [[ -z "${pv}" || "${nodes}" == *" ${node} "* ]] && continue
    log "Volume ${claim} perdu avec le nœud ${node} : recréé vide"
    k -n "${NS}" delete pvc "${claim}" --wait=false >/dev/null 2>&1 || true
    k -n "${NS}" delete pod -l "app.kubernetes.io/name=postgres" --ignore-not-found >/dev/null
    k -n "${NS}" delete pod -l "app.kubernetes.io/name=collector-rabbitmq" --ignore-not-found >/dev/null
    k delete pv "${pv}" --wait=false >/dev/null 2>&1 || true
  done < <(k get pv -o jsonpath='{range .items[?(@.spec.storageClassName=="local-path")]}{.metadata.name} {.spec.nodeAffinity.required.nodeSelectorTerms[0].matchExpressions[0].values[0]} {.spec.claimRef.name}{"\n"}{end}')
}
purge_orphan_volumes

log "PostgreSQL, Mailpit et RabbitMQ"
k -n "${NS}" apply -f "${AWS_DIR}/k8s/postgres.yaml" -f "${AWS_DIR}/k8s/mailpit.yaml" >/dev/null
retry 6 5 k -n "${NS}" apply -f "${AWS_DIR}/k8s/rabbitmq-cluster.yaml" >/dev/null ||
  fail "création du cluster RabbitMQ impossible"
k -n "${NS}" rollout status statefulset/postgres --timeout=5m
k -n "${NS}" rollout status deployment/mailpit --timeout=3m
k -n "${NS}" wait rabbitmqcluster/collector-rabbitmq --for=condition=AllReplicasReady --timeout=10m

log "Keycloak (${PUBLIC_URL}/keycloak)"
k -n "${NS}" create configmap keycloak-realm --from-file="${REPO_ROOT}/infra/keycloak/realm-collector.json" \
  --dry-run=client -o yaml | k apply -f - >/dev/null
# Seule cette variable est remplacée (liste littérale, volontairement entre apostrophes).
# shellcheck disable=SC2016
envsubst '${PUBLIC_URL}' <"${AWS_DIR}/k8s/keycloak.yaml" | k -n "${NS}" apply -f - >/dev/null
k -n "${NS}" rollout status deployment/keycloak --timeout=10m

log "Chart ${RELEASE} (${IMAGE_TAG})"
helm upgrade --install "${RELEASE}" "${CHART}" "${HELM_BASE[@]}" \
  --set-string "jwt.issuer=${PUBLIC_URL}/keycloak/realms/collector" \
  --set-string "services.web.env.APP_URL=${PUBLIC_URL}" \
  --set-string "services.web.env.KEYCLOAK_ISSUER=${PUBLIC_URL}/keycloak/realms/collector" \
  --wait --timeout 10m
k -n "${NS}" wait gateway/collector-gateway --for=condition=Programmed --timeout=3m

log "Vérifications (${PUBLIC_URL})"
FAILED=0
# https_code <chemin> : code HTTP par la Gateway, autorité du cluster comme seule référence.
https_code() { curl -s -o /dev/null -m 10 -w '%{http_code}' --cacert "${GEN_DIR}/ca.crt" "${PUBLIC_URL}$1" || true; }
check() {
  if [[ "$2" == "$3" ]]; then printf '  OK    %-56s %s\n' "$1" "$3"; else
    printf '  ÉCHEC %-56s attendu %s, obtenu %s\n' "$1" "$2" "$3"
    FAILED=$((FAILED + 1))
  fi
}
# Le nom DNS du NLB se propage en quelques minutes.
for _ in $(seq 1 60); do
  [[ "$(https_code /api/catalog/health)" == "200" ]] && break
  sleep 5
done
# eventually <code attendu> <chemin> : code obtenu, après au plus 1 minute d'essais (les routes
# et politiques arrivent aux proxys Envoy quelques secondes après la mise à jour).
eventually() {
  local code
  for _ in $(seq 1 12); do
    code="$(https_code "$2")"
    [[ "${code}" == "$1" ]] && break
    sleep 5
  done
  echo "${code}"
}
check "GET /api/catalog/health (HTTPS)" 200 "$(eventually 200 /api/catalog/health)"
check "GET /api/catalog/articles (public)" 200 "$(eventually 200 /api/catalog/articles)"
check "GET / (application web)" 200 "$(eventually 200 /)"
check "GET /api/notification/notifications sans jeton" 401 "$(eventually 401 /api/notification/notifications)"
check "GET /keycloak/realms/collector (Keycloak)" 200 "$(eventually 200 /keycloak/realms/collector)"
k -n "${NS}" get deploy,hpa
[[ "${FAILED}" -eq 0 ]] || fail "${FAILED} vérification(s) en échec"

cat <<EOF

Environnement staging prêt : ${PUBLIC_URL}
  - certificat auto-signé : importer ${GEN_DIR}/ca.crt dans le navigateur, ou accepter l'alerte ;
  - comptes de test du realm : acheteur, vendeur, admin (mot de passe = identifiant) ;
  - tests : BASE_URL=${PUBLIC_URL}/api/catalog KEYCLOAK_URL=${PUBLIC_URL}/keycloak \\
      CURL_CA_BUNDLE=${GEN_DIR}/ca.crt NS=${NS} KUBE_CONTEXT=${CONTEXT} \\
      KEYCLOAK_ADMIN_PASSWORD=\$(kubectl --context ${CONTEXT} -n ${NS} get secret platform-credentials -o jsonpath='{.data.KEYCLOAK_ADMIN_PASSWORD}' | base64 -d) \\
      infra/k8s/lab/test-auth.sh

Facturé tant qu'il existe (environ 0,32 \$ par heure) : le détruire avec infra/aws/down.sh.
EOF
