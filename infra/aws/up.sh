#!/usr/bin/env bash
# Crée les environnements staging et production sur EKS (AWS Academy Learner Lab) et y déploie
# Collector.shop par Argo CD. Documentation : docs/deploiement-aws.md, docs/observabilite.md.
# Idempotent : peut être relancé.
#
#  1. VPC et cluster EKS (Terraform, infra/terraform/aws), kubeconfig (contexte collector-eks),
#     nombre de nœuds (NODE_COUNT) ;
#  2. plateforme : stockage local-path, metrics-server, Envoy Gateway (et sa GatewayClass),
#     cert-manager et son autorité auto-signée, RabbitMQ Cluster Operator, Argo CD,
#     kube-prometheus-stack (tableau de bord, alertes, métriques d'Envoy) ;
#  3. pour chaque environnement : Secrets, Gateway et son répartiteur de charge (NLB),
#     certificat TLS de son nom DNS, PostgreSQL, RabbitMQ, Keycloak et Mailpit, puis
#     Application Argo CD du chart collector (branche suivie, images de values-image.yaml),
#     et vérifications en HTTPS.
#
# Usage : infra/aws/up.sh
#   ENVIRONMENTS="staging production"  environnements à déployer (défaut : les deux) ;
#   STAGING_REVISION=develop            branche suivie par staging ;
#   PRODUCTION_REVISION=main            branche suivie par production (ignorée tant qu'elle ne
#                                       contient pas le chart) ;
#   NODE_COUNT=4                        nœuds voulus (2 à 4, jamais réduit par le script).
# Prérequis : aws (session du Learner Lab), terraform, kubectl, helm, jq, openssl, envsubst, git,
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
ARGOCD_CHART_VERSION="10.20.13" # Argo CD v3.6.7
KUBE_PROMETHEUS_STACK_VERSION="96.9.3"
IMAGE_REGISTRY="ghcr.io/joosxphh/collector-shop"
APPS=(catalog-service moderation-service notification-service web)

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "${TMP_DIR}"' EXIT

read -r -a ENVIRONMENTS <<<"${ENVIRONMENTS:-staging production}"
declare -A REVISIONS=([staging]="${STAGING_REVISION:-develop}" [production]="${PRODUCTION_REVISION:-main}")
NODE_COUNT="${NODE_COUNT:-4}"

for cmd in aws terraform kubectl helm jq openssl envsubst git docker curl; do
  command -v "${cmd}" >/dev/null || fail "commande manquante : ${cmd}"
done
require_aws_session
mkdir -p "${GEN_DIR}"

# Branche suivie par chaque environnement et étiquette de ses images (values-image.yaml de la
# branche, écrite par pull request, ADR 0016). Une branche sans le chart (main avant la
# première fusion de develop) est ignorée.
declare -A IMAGE_TAGS=()
DEPLOYED=()
for env in "${ENVIRONMENTS[@]}"; do
  [[ -n "${REVISIONS[${env}]:-}" ]] || fail "environnement inconnu : ${env}"
  rev="${REVISIONS[${env}]}"
  git -C "${REPO_ROOT}" fetch -q origin "${rev}"
  if ! tag_file="$(git -C "${REPO_ROOT}" show "FETCH_HEAD:infra/helm/collector/values-image.yaml" 2>/dev/null)"; then
    log "${env} ignoré : la branche ${rev} ne contient pas encore le chart (values-image.yaml)"
    continue
  fi
  IMAGE_TAGS[${env}]="$(sed -n 's/^  tag: *//p' <<<"${tag_file}")"
  log "${env} : branche ${rev}, images ${IMAGE_REGISTRY}/<application>:${IMAGE_TAGS[${env}]}"
  for app in "${APPS[@]}"; do
    docker manifest inspect "${IMAGE_REGISTRY}/${app}:${IMAGE_TAGS[${env}]}" >/dev/null 2>&1 ||
      fail "${IMAGE_REGISTRY}/${app}:${IMAGE_TAGS[${env}]} introuvable sans authentification"
  done
  echo "les 4 images sont publiées et publiques"
  DEPLOYED+=("${env}")
done
((${#DEPLOYED[@]} > 0)) || fail "aucun environnement à déployer"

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
NODE_GROUP="$(tf output -raw node_group_name)"
# Nœuds voulus : pas d'autoscaler de nœuds dans le Learner Lab (rôle IAM dédié impossible).
# Les deux environnements, Argo CD et la supervision demandent environ 6,5 vCPU de requêtes :
# avec 3 nœuds (5,8 vCPU), des pods de production restent en attente (docs).
current_nodes="$(aws eks describe-nodegroup --cluster-name "${CLUSTER_NAME}" --nodegroup-name "${NODE_GROUP}" \
  --query 'nodegroup.scalingConfig.desiredSize' --output text)"
if ((current_nodes < NODE_COUNT)); then
  log "Node group : ${current_nodes} -> ${NODE_COUNT} nœuds"
  aws eks update-nodegroup-config --cluster-name "${CLUSTER_NAME}" --nodegroup-name "${NODE_GROUP}" \
    --scaling-config "desiredSize=${NODE_COUNT}" >/dev/null
  aws eks wait nodegroup-active --cluster-name "${CLUSTER_NAME}" --nodegroup-name "${NODE_GROUP}"
fi
wait_for_nodes "${NODE_GROUP}"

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
# GatewayClass commune aux Gateways des deux environnements (ressource de cluster, hors des
# Applications Argo CD, dont le projet n'admet aucune ressource de cluster).
k apply -f - >/dev/null <<'YAML'
apiVersion: gateway.networking.k8s.io/v1
kind: GatewayClass
metadata:
  name: envoy-gateway
  labels:
    app.kubernetes.io/part-of: collector-shop
spec:
  controllerName: gateway.envoyproxy.io/gatewayclass-controller
YAML

log "cert-manager ${CERT_MANAGER_VERSION}"
apply_release "https://github.com/cert-manager/cert-manager/releases/download/${CERT_MANAGER_VERSION}/cert-manager.yaml" \
  "${CERT_MANAGER_SHA256}"
k -n cert-manager wait deployment --all --for=condition=Available --timeout=5m
log "Autorité de certification du cluster (auto-signée)"
# Le webhook de cert-manager peut refuser les premières ressources : nouvel essai.
retry 6 5 k apply -f "${AWS_DIR}/k8s/tls.yaml" >/dev/null || fail "création de l'autorité impossible"
k -n cert-manager wait certificate/collector-ca --for=condition=Ready --timeout=3m
k -n cert-manager get secret collector-ca -o jsonpath='{.data.ca\.crt}' | base64 -d >"${GEN_DIR}/ca.crt"
echo "autorité exportée : ${GEN_DIR}/ca.crt"

log "RabbitMQ Cluster Operator ${RABBITMQ_OPERATOR_VERSION}"
# Le webhook de cert-manager peut refuser les premiers certificats : nouvel essai.
retry 6 5 apply_release \
  "https://github.com/rabbitmq/cluster-operator/releases/download/${RABBITMQ_OPERATOR_VERSION}/cluster-operator.yml" \
  "${RABBITMQ_OPERATOR_SHA256}" || fail "installation de l'opérateur RabbitMQ impossible"
k -n rabbitmq-system wait deployment/rabbitmq-cluster-operator --for=condition=Available --timeout=5m


log "Argo CD (chart ${ARGOCD_CHART_VERSION})"
helm upgrade --install argocd argo-cd --repo https://argoproj.github.io/argo-helm \
  --version "${ARGOCD_CHART_VERSION}" --kube-context "${CONTEXT}" -n argocd --create-namespace \
  -f "${REPO_ROOT}/infra/argocd/values.yaml" --wait --timeout 10m
k apply -f "${REPO_ROOT}/infra/argocd/project.yaml" >/dev/null

log "Supervision : kube-prometheus-stack ${KUBE_PROMETHEUS_STACK_VERSION}"
k create namespace monitoring --dry-run=client -o yaml | k apply -f - >/dev/null
# Identifiants de Grafana, générés une fois (jamais le mot de passe par défaut du chart).
if ! k -n monitoring get secret grafana-admin >/dev/null 2>&1; then
  (umask 077 && openssl rand -hex 16 | tr -d '\n' >"${TMP_DIR}/grafana-password")
  k -n monitoring create secret generic grafana-admin --from-literal=admin-user=admin \
    --from-file=admin-password="${TMP_DIR}/grafana-password" >/dev/null
fi
helm upgrade --install kps kube-prometheus-stack --repo https://prometheus-community.github.io/helm-charts \
  --version "${KUBE_PROMETHEUS_STACK_VERSION}" --kube-context "${CONTEXT}" -n monitoring \
  -f "${REPO_ROOT}/infra/monitoring/kube-prometheus-stack-values.yaml" --wait --timeout 10m
# Tableaux de bord versionnés, lus par le sidecar de Grafana (étiquette grafana_dashboard=1).
k -n monitoring create configmap collector-dashboards --from-file="${REPO_ROOT}/infra/monitoring/dashboards" \
  --dry-run=client -o yaml | k label --local -f - grafana_dashboard=1 -o yaml | k apply -f - >/dev/null
k apply -f "${REPO_ROOT}/infra/monitoring/podmonitor-envoy.yaml" -f "${REPO_ROOT}/infra/monitoring/alerts.yaml" >/dev/null

# Volumes local-path dont le nœud n'existe plus (nœuds remplacés après un redémarrage de la
# session du Learner Lab) : leurs données ont disparu avec le disque du nœud, et les pods qui
# les réclament resteraient en attente. Les PVC et PV sont supprimés pour être recréés vides ;
# PostgreSQL se réinitialise alors depuis le Secret platform-credentials.
purge_orphan_volumes() {
  local nodes pv node claim namespace
  nodes=" $(k get nodes -o jsonpath='{.items[*].metadata.name}') "
  while read -r pv node namespace claim; do
    [[ -z "${pv}" || "${nodes}" == *" ${node} "* ]] && continue
    log "Volume ${namespace}/${claim} perdu avec le nœud ${node} : recréé vide"
    k -n "${namespace}" delete pvc "${claim}" --wait=false >/dev/null 2>&1 || true
    k -n "${namespace}" delete pod -l "app.kubernetes.io/name=postgres" --ignore-not-found >/dev/null
    k -n "${namespace}" delete pod -l "app.kubernetes.io/name=collector-rabbitmq" --ignore-not-found >/dev/null
    k delete pv "${pv}" --wait=false >/dev/null 2>&1 || true
  done < <(k get pv -o jsonpath='{range .items[?(@.spec.storageClassName=="local-path")]}{.metadata.name} {.spec.nodeAffinity.required.nodeSelectorTerms[0].matchExpressions[0].values[0]} {.spec.claimRef.namespace} {.spec.claimRef.name}{"\n"}{end}')
}
purge_orphan_volumes

# Mots de passe d'un environnement, générés une fois et conservés dans platform-credentials.
CREDENTIAL_KEYS=(POSTGRES_PASSWORD CATALOG_DB_PASSWORD MODERATION_DB_PASSWORD NOTIFICATION_DB_PASSWORD
  KEYCLOAK_DB_PASSWORD KEYCLOAK_ADMIN_PASSWORD KEYCLOAK_CATALOG_CLIENT_SECRET SESSION_SECRET)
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
public_host() {
  k -n envoy-gateway-system get service "collector-gateway-${NS}" \
    -o jsonpath='{.status.loadBalancer.ingress[0].hostname}' 2>/dev/null || true
}
# application <true|false> : Application Argo CD de l'environnement (false : Gateway seule, sans
# applications ni TLS). Seules ces variables sont remplacées (liste littérale, volontairement
# entre apostrophes).
application() {
  # shellcheck disable=SC2016
  SERVICES_ENABLED="$1" TLS_ENABLED="$1" ENVIRONMENT="${NS}" REVISION="${REVISIONS[${NS}]}" \
    PUBLIC_URL="${PUBLIC_URL:-}" envsubst \
    '${ENVIRONMENT} ${REVISION} ${PUBLIC_URL} ${SERVICES_ENABLED} ${TLS_ENABLED}' \
    <"${REPO_ROOT}/infra/argocd/application.yaml" | k apply -f - >/dev/null
  # Lecture immédiate de la branche, sans attendre la vérification périodique (3 minutes).
  k -n argocd annotate application "collector-${NS}" argocd.argoproj.io/refresh=hard --overwrite >/dev/null
}
# wait_application : synchronisée sur le dernier commit de la branche, et en bonne santé.
wait_application() {
  local status=""
  for _ in $(seq 1 90); do
    sleep 10
    status="$(k -n argocd get application "collector-${NS}" \
      -o jsonpath='{.status.sync.status}/{.status.health.status}/{.status.operationState.phase}')"
    [[ "${status}" == "Synced/Healthy/Succeeded" ]] && return 0
  done
  fail "Application collector-${NS} : ${status} après 15 minutes (kubectl -n argocd describe application collector-${NS})"
}

FAILED=0
# https_code <chemin> : code HTTP par la Gateway, autorité du cluster comme seule référence.
https_code() { curl -s -o /dev/null -m 10 -w '%{http_code}' --cacert "${GEN_DIR}/ca.crt" "${PUBLIC_URL}$1" || true; }
check() {
  if [[ "$2" == "$3" ]]; then printf '  OK    %-56s %s\n' "$1" "$3"; else
    printf '  ÉCHEC %-56s attendu %s, obtenu %s\n' "$1" "$2" "$3"
    FAILED=$((FAILED + 1))
  fi
}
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

declare -A PUBLIC_URLS=()
deploy_environment() {
  NS="$1"
  PUBLIC_URL=""
  log "${NS} : namespace et Secrets (générés une fois, jamais versionnés)"
  k create namespace "${NS}" --dry-run=client -o yaml | k apply -f - >/dev/null
  if ! k -n "${NS}" get secret platform-credentials >/dev/null 2>&1; then
    (
      umask 077
      for key in "${CREDENTIAL_KEYS[@]}"; do printf '%s=%s\n' "${key}" "$(openssl rand -hex 24)"; done
    ) >"${TMP_DIR}/platform.env"
    k -n "${NS}" create secret generic platform-credentials --from-env-file="${TMP_DIR}/platform.env" >/dev/null
  fi
  app_secret catalog-service \
    "CATALOG_DATABASE_URL=$(db_url catalog "$(credential CATALOG_DB_PASSWORD)")" \
    "KEYCLOAK_CATALOG_CLIENT_SECRET=$(credential KEYCLOAK_CATALOG_CLIENT_SECRET)"
  app_secret moderation-service "MODERATION_DATABASE_URL=$(db_url moderation "$(credential MODERATION_DB_PASSWORD)")"
  app_secret notification-service "NOTIFICATION_DATABASE_URL=$(db_url notification "$(credential NOTIFICATION_DB_PASSWORD)")"
  app_secret web "SESSION_SECRET=$(credential SESSION_SECRET)"

  # Release Helm d'avant Argo CD (staging, COL-25) : les ressources restent et passent sous
  # Argo CD, seul l'historique de Helm est retiré.
  if [[ -n "$(k -n "${NS}" get secret -l owner=helm,name="${RELEASE}" -o name 2>/dev/null)" ]]; then
    log "${NS} : release Helm ${RELEASE} reprise par Argo CD"
    k -n "${NS}" delete secret -l owner=helm,name="${RELEASE}" >/dev/null
  fi

  log "${NS} : Gateway et répartiteur de charge (NLB)"
  # Premier passage seulement : Gateway seule, pour connaître le nom DNS du répartiteur, dont
  # dépendent le certificat, Keycloak et les adresses de web.
  if [[ -z "$(public_host)" ]]; then
    application false
    for _ in $(seq 1 90); do
      [[ -n "$(public_host)" ]] && break
      sleep 10
    done
  fi
  PUBLIC_HOST="$(public_host)"
  [[ -n "${PUBLIC_HOST}" ]] || fail "le répartiteur de charge de ${NS} n'a pas reçu de nom DNS"
  PUBLIC_URL="https://${PUBLIC_HOST}"
  PUBLIC_URLS[${NS}]="${PUBLIC_URL}"
  echo "${PUBLIC_URL}"

  log "${NS} : certificat TLS de ${PUBLIC_HOST}"
  # shellcheck disable=SC2016
  ENVIRONMENT="${NS}" PUBLIC_HOST="${PUBLIC_HOST}" envsubst '${ENVIRONMENT} ${PUBLIC_HOST}' \
    <"${AWS_DIR}/k8s/tls-certificate.yaml" | k apply -f - >/dev/null
  k -n "${NS}" wait "certificate/collector-${NS}-tls" --for=condition=Ready --timeout=3m

  log "${NS} : PostgreSQL, Mailpit et RabbitMQ"
  k -n "${NS}" apply -f "${AWS_DIR}/k8s/postgres.yaml" -f "${AWS_DIR}/k8s/mailpit.yaml" >/dev/null
  retry 6 5 k -n "${NS}" apply -f "${AWS_DIR}/k8s/rabbitmq-cluster.yaml" >/dev/null ||
    fail "création du cluster RabbitMQ impossible"
  k -n "${NS}" rollout status statefulset/postgres --timeout=5m
  k -n "${NS}" rollout status deployment/mailpit --timeout=3m
  k -n "${NS}" wait rabbitmqcluster/collector-rabbitmq --for=condition=AllReplicasReady --timeout=10m

  log "${NS} : Keycloak (${PUBLIC_URL}/keycloak)"
  k -n "${NS}" create configmap keycloak-realm --from-file="${REPO_ROOT}/infra/keycloak/realm-collector.json" \
    --dry-run=client -o yaml | k apply -f - >/dev/null
  # shellcheck disable=SC2016
  PUBLIC_URL="${PUBLIC_URL}" envsubst '${PUBLIC_URL}' <"${AWS_DIR}/k8s/keycloak.yaml" | k -n "${NS}" apply -f - >/dev/null
  k -n "${NS}" rollout status deployment/keycloak --timeout=10m

  log "${NS} : Application Argo CD collector-${NS} (branche ${REVISIONS[${NS}]}, ${IMAGE_TAGS[${NS}]})"
  application true
  wait_application
  k -n "${NS}" wait gateway/collector-gateway --for=condition=Programmed --timeout=3m

  log "${NS} : vérifications (${PUBLIC_URL})"
  # Le nom DNS du NLB se propage en quelques minutes.
  for _ in $(seq 1 60); do
    [[ "$(https_code /api/catalog/health)" == "200" ]] && break
    sleep 5
  done
  check "GET /api/catalog/health (HTTPS)" 200 "$(eventually 200 /api/catalog/health)"
  check "GET /api/catalog/articles (public)" 200 "$(eventually 200 /api/catalog/articles)"
  check "GET / (application web)" 200 "$(eventually 200 /)"
  check "GET /api/notification/notifications sans jeton" 401 "$(eventually 401 /api/notification/notifications)"
  check "GET /keycloak/realms/collector (Keycloak)" 200 "$(eventually 200 /keycloak/realms/collector)"
  check "GET /metrics par la gateway (non routé)" 404 "$(eventually 404 /metrics)"
  k -n "${NS}" get deploy,hpa
}

for env in "${DEPLOYED[@]}"; do deploy_environment "${env}"; done
[[ "${FAILED}" -eq 0 ]] || fail "${FAILED} vérification(s) en échec"

echo
echo "Environnements prêts :"
for env in "${DEPLOYED[@]}"; do
  printf '  - %-10s %s (branche %s, %s)\n' "${env}" "${PUBLIC_URLS[${env}]}" "${REVISIONS[${env}]}" "${IMAGE_TAGS[${env}]}"
done
cat <<TXT

  - certificat auto-signé : importer ${GEN_DIR}/ca.crt dans le navigateur, ou accepter l'alerte ;
  - comptes de test du realm : acheteur, vendeur, admin (mot de passe = identifiant) ;
  - Argo CD : kubectl --context ${CONTEXT} -n argocd port-forward svc/argocd-server 8443:443
      puis https://localhost:8443, utilisateur admin, mot de passe :
      kubectl --context ${CONTEXT} -n argocd get secret argocd-initial-admin-secret -o jsonpath='{.data.password}' | base64 -d
  - Grafana : kubectl --context ${CONTEXT} -n monitoring port-forward svc/kps-grafana 3000:80
      puis http://localhost:3000, utilisateur admin, mot de passe :
      kubectl --context ${CONTEXT} -n monitoring get secret grafana-admin -o jsonpath='{.data.admin-password}' | base64 -d
  - test de charge depuis le cluster : infra/aws/load-test.sh staging
  - tests : BASE_URL=<adresse>/api/catalog KEYCLOAK_URL=<adresse>/keycloak \\
      CURL_CA_BUNDLE=${GEN_DIR}/ca.crt NS=<environnement> KUBE_CONTEXT=${CONTEXT} \\
      KEYCLOAK_ADMIN_PASSWORD=\$(kubectl --context ${CONTEXT} -n <environnement> get secret platform-credentials -o jsonpath='{.data.KEYCLOAK_ADMIN_PASSWORD}' | base64 -d) \\
      infra/k8s/lab/test-auth.sh

Facturé tant qu'il existe (environ 0,55 \$ par heure avec 4 nœuds) : le détruire avec infra/aws/down.sh.
TXT
