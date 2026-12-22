#!/usr/bin/env bash
# Vérifie l'authentification (gateway) et l'autorisation (catalog-service) du labo COL-29,
# puis le parcours vendeur de bout en bout (boutique, soumission d'article, événement RabbitMQ).
#
# Prérequis : labo créé par setup.sh, infrastructure démarrée (pnpm infra:up), jq.
# Usage : infra/k8s/lab/test-auth.sh
#
# Autre cluster (staging sur EKS, voir docs/deploiement-aws.md) : BASE_URL, KEYCLOAK_URL,
# KEYCLOAK_ADMIN_PASSWORD, NS (namespace des services, défaut collector), KUBE_CONTEXT et,
# pour un certificat auto-signé, CURL_CA_BUNDLE.
#
# Événements : lus sur le RabbitMQ du cluster (RabbitmqCluster du namespace, par un
# port-forward) s'il en a un, sinon sur celui de docker compose (RABBITMQ_API).
#
# L'origine de chaque réponse est contrôlée, pas seulement son code :
#   - réponse d'Envoy (rejet JWT) : texte brut (content-type: text/plain) ;
#   - réponse de catalog-service (NestJS), erreurs comprises : JSON (application/json).
#     L'en-tête x-powered-by, retiré depuis le scan OWASP ZAP, ne permet plus de les distinguer.
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../../.." && pwd)"
GET_TOKEN="${REPO_ROOT}/infra/keycloak/get-token.sh"
BASE_URL="${BASE_URL:-http://localhost:8080/api/catalog}"
KEYCLOAK_URL="${KEYCLOAK_URL:-http://localhost:8180}"
NS="${NS:-collector}"
EVENT_QUEUE="test-auth-$$"
PORT_FORWARD_PID=""
# kc <arguments kubectl> : kubectl sur le contexte KUBE_CONTEXT, ou le contexte courant.
kc() { kubectl ${KUBE_CONTEXT:+--context "${KUBE_CONTEXT}"} "$@"; }

passed=0
failed=0
RESPONSE_DIR="$(mktemp -d)"
# rabbitmq <méthode> <chemin> [corps JSON] : appel de l'API de gestion (vhost /).
rabbitmq() {
  curl -sf -u "${RABBITMQ_AUTH}" -X "$1" -H 'Content-Type: application/json' \
    ${3:+--data "$3"} "${RABBITMQ_API}$2"
}
cleanup() {
  rm -rf "${RESPONSE_DIR}"
  rabbitmq DELETE "/queues/%2F/${EVENT_QUEUE}" >/dev/null 2>&1 || true
  [[ -z "${PORT_FORWARD_PID}" ]] || kill "${PORT_FORWARD_PID}" 2>/dev/null || true
}
trap cleanup EXIT

# API de gestion du RabbitMQ où publient les services, pour observer les événements.
RMQ_CLUSTER="$(kc -n "${NS}" get rabbitmqcluster -o jsonpath='{.items[0].metadata.name}' 2>/dev/null || true)"
if [[ -n "${RMQ_CLUSTER}" ]]; then
  # Cluster Operator : identifiants générés dans <cluster>-default-user, API par port-forward.
  rmq_secret() {
    kc -n "${NS}" get secret "${RMQ_CLUSTER}-default-user" -o jsonpath="{.data.$1}" | base64 -d
  }
  RABBITMQ_AUTH="$(rmq_secret username):$(rmq_secret password)"
  # Port local libre choisi par kubectl (« :15672 »), relevé dans sa sortie. kubectl est lancé
  # directement, pas par kc : $! doit désigner son processus pour que cleanup l'arrête.
  kubectl ${KUBE_CONTEXT:+--context "${KUBE_CONTEXT}"} -n "${NS}" port-forward \
    "service/${RMQ_CLUSTER}" :15672 >"${RESPONSE_DIR}/port-forward.log" 2>&1 &
  PORT_FORWARD_PID=$!
  rmq_port=""
  for _ in $(seq 1 30); do
    rmq_port="$(sed -n 's/^Forwarding from 127\.0\.0\.1:\([0-9]*\) .*/\1/p' "${RESPONSE_DIR}/port-forward.log")"
    [[ -n "${rmq_port}" ]] && break
    sleep 1
  done
  [[ -n "${rmq_port}" ]] || { echo "port-forward vers ${RMQ_CLUSTER} impossible" >&2; exit 1; }
  RABBITMQ_API="http://localhost:${rmq_port}/api"
  curl -sf -o /dev/null -u "${RABBITMQ_AUTH}" "${RABBITMQ_API}/overview" ||
    { echo "API de gestion de ${RMQ_CLUSTER} injoignable" >&2; exit 1; }
else
  # RabbitMQ de docker compose.
  RABBITMQ_API="${RABBITMQ_API:-http://localhost:15673/api}"
  RABBITMQ_AUTH="${RABBITMQ_USER:-collector}:${RABBITMQ_PASSWORD:-collector}"
fi
echo "Événements lus sur ${RMQ_CLUSTER:-le RabbitMQ de docker compose} (${RABBITMQ_API})"

# request <méthode> <chemin> [options curl...] : remplit STATUS, HEADERS, BODY
request() {
  local method="$1" path="$2"
  shift 2
  STATUS="$(curl -s -o "${RESPONSE_DIR}/body" -D "${RESPONSE_DIR}/headers" -w '%{http_code}' \
    -X "${method}" "$@" "${BASE_URL}${path}")"
  HEADERS="$(tr -d '\r' <"${RESPONSE_DIR}/headers")"
  BODY="$(cat "${RESPONSE_DIR}/body")"
}

from_service() { grep -qi '^content-type: application/json' <<<"${HEADERS}"; }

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
CATEGORY_ID="$(jq -r --arg name "${CATEGORY_NAME}" '.[] | select(.name == $name) | .id' <<<"${BODY}")"

echo
echo "Parcours vendeur via la gateway (US-05, US-06)"
# File d'écoute temporaire liée à l'exchange des événements (déclaré s'il n'existe pas encore).
rabbitmq PUT /exchanges/%2F/collector.events '{"type":"topic","durable":true}' >/dev/null
# RabbitMQ 4 refuse les files non durables partagées : file durable, supprimée en fin de script
# et, à défaut, expirée par le broker après 5 minutes sans utilisation.
rabbitmq PUT "/queues/%2F/${EVENT_QUEUE}" '{"durable":true,"arguments":{"x-expires":300000}}' \
  >/dev/null
rabbitmq POST "/bindings/%2F/e/collector.events/q/${EVENT_QUEUE}" \
  '{"routing_key":"article.submitted"}' >/dev/null

SHOP_NAME="Boutique test auth $$"
request POST /shops -H "Authorization: Bearer ${VENDEUR}" -H 'Content-Type: application/json' \
  --data "{\"name\":\"${SHOP_NAME}\"}"
check "jeton vendeur : création de boutique" 201 service '"badge":"Vendeur particulier"'
SHOP_ID="$(jq -r .id <<<"${BODY}")"

ARTICLE_JSON="$(jq -nc --arg shop "${SHOP_ID}" --arg category "${CATEGORY_ID}" '{
  shopId: $shop, categoryId: $category, title: "Affiche test auth",
  description: "Affiche de concert signée, soumise par test-auth.sh",
  priceCents: 12000, shippingCents: 800,
  photoUrls: ["https://images.collector.test/1.jpg", "https://images.collector.test/2.jpg"]}')"
request POST /articles -H "Authorization: Bearer ${ACHETEUR}" -H 'Content-Type: application/json' \
  --data "${ARTICLE_JSON}"
check "jeton acheteur : soumission d'article" 403 service '"statusCode":403'
request POST /articles -H "Authorization: Bearer ${VENDEUR}" -H 'Content-Type: application/json' \
  --data "$(jq -c 'del(.photoUrls)' <<<"${ARTICLE_JSON}")"
check "jeton vendeur, article sans photo" 400 service 'photoUrls'
request POST /articles -H "Authorization: Bearer ${VENDEUR}" -H 'Content-Type: application/json' \
  --data "${ARTICLE_JSON}"
check "jeton vendeur : soumission d'article" 201 service '"status":"SOUMIS"'
ARTICLE_ID="$(jq -r .id <<<"${BODY}")"
# Le catalogue public ne montre l'article qu'une fois approuvé par moderation-service
# (US-07), avec sa date de publication. Selon la vitesse de la modération, il peut l'être dès
# la première lecture : on attend la publication (30 s au plus) plutôt que de parier sur 404.
for _ in $(seq 1 30); do
  request GET "/articles/${ARTICLE_ID}"
  [[ "${STATUS}" == "404" ]] || break
  sleep 1
done
check "article soumis publié après modération (US-07)" 200 service '"publishedAt":"[0-9]{4}-'

# Un seul message attendu : celui de l'article accepté (ni le 403 ni le 400 ne publient).
sleep 1
EVENTS="$(rabbitmq POST "/queues/%2F/${EVENT_QUEUE}/get" \
  '{"count":10,"ackmode":"ack_requeue_false","encoding":"auto"}' | jq -c '[.[].payload | fromjson]')"
if [[ "$(jq -r --arg id "${ARTICLE_ID}" \
  'length == 1 and .[0].type == "article.submitted" and .[0].payload.articleId == $id' \
  <<<"${EVENTS}")" == true ]]; then
  passed=$((passed + 1))
  printf '  OK    %-58s %s\n' "événement article.submitted reçu sur RabbitMQ" "1 message"
else
  failed=$((failed + 1))
  printf '  ÉCHEC %-58s reçu : %s\n' "événement article.submitted reçu sur RabbitMQ" "${EVENTS:0:200}"
fi

echo
echo "Accès direct au service, sans passer par la gateway (NetworkPolicy)"
# direct_call <namespace> [labels] : affiche « <code HTTP> <code de sortie curl> ».
# La pause laisse au contrôleur de NetworkPolicy (kube-router) le temps de prendre en
# compte l'IP du nouveau pod ; sans elle, même un pod autorisé est refusé.
# Appel direct au Service, interne au cluster du labo, sans TLS : URL http marquées NOSONAR.
# shellcheck disable=SC2016 # variables développées dans le pod, pas ici
DIRECT_CALL_SCRIPT='sleep 8; code=$(curl -s -m 5 -o /dev/null -w "%{http_code}" -X POST -H "Content-Type: application/json" -H "x-user-id: pirate" -H "x-user-roles: WyJhZG1pbiJd" --data "{\"name\":\"\"}" http://catalog-service.'"${NS}"'/categories); echo "$code $?"' # NOSONAR labo sans TLS
direct_call() {
  local namespace="$1" labels="${2:-}"
  local pod_args=(${KUBE_CONTEXT:+--context "${KUBE_CONTEXT}"} -n "${namespace}" run "auth-direct-$$-${RANDOM}" --rm -i --restart=Never --quiet
    --image=curlimages/curl:8.17.0)
  if [[ -n "${labels}" ]]; then
    pod_args+=(--labels="${labels}")
  fi
  kubectl "${pod_args[@]}" -- sh -c "${DIRECT_CALL_SCRIPT}" 2>/dev/null | tail -1 # NOSONAR labo sans TLS
}
# Témoin : un pod portant les labels des proxys Envoy, dans leur namespace, passe (nom vide :
# 400 du service, rien n'est écrit).
control="$(direct_call envoy-gateway-system \
  'app.kubernetes.io/component=proxy,app.kubernetes.io/managed-by=envoy-gateway')"
# Tout autre pod est refusé, sans réponse HTTP : kube-router (k3s) rejette la connexion
# (curl sort en 7), l'agent du VPC CNI (EKS) ignore les paquets (délai dépassé, 28).
attacker="$(direct_call default)"
if [[ "${control%% *}" != "000" && "${attacker}" =~ ^000\ (7|28)$ ]]; then
  passed=$((passed + 1))
  printf '  OK    %-58s témoin %s, autre pod refusé\n' "accès direct réservé aux proxys Envoy" "${control%% *}"
else
  failed=$((failed + 1))
  printf '  ÉCHEC %-58s témoin « %s », autre pod « %s »\n' "accès direct réservé aux proxys Envoy" "${control}" "${attacker}"
fi

echo
echo "Résultat : ${passed} réussi(s), ${failed} échec(s)"
[ "${failed}" -eq 0 ]
