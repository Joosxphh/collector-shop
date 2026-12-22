#!/usr/bin/env bash
# Fonctions et constantes communes à up.sh et down.sh. À inclure, pas à exécuter.
# Variables lues par les scripts qui incluent ce fichier :
# shellcheck disable=SC2034

AWS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${AWS_DIR}/../.." && pwd)"
TF_DIR="${REPO_ROOT}/infra/terraform/aws"
GEN_DIR="${AWS_DIR}/.generated"
CONTEXT="collector-eks"
NS="staging"
RELEASE="collector"
# Service du proxy Envoy (gateway.serviceName de values-staging.yaml).
GATEWAY_SERVICE="collector-gateway-staging"
export AWS_REGION="${AWS_REGION:-us-east-1}"
export AWS_PAGER=""
# API du cluster joignable depuis la seule adresse IPv4 publique de ce poste (relevée à chaque
# exécution ; ADMIN_CIDRS pour une autre liste, au format JSON).
if [[ -z "${TF_VAR_admin_cidrs:-}" ]]; then
  if [[ -n "${ADMIN_CIDRS:-}" ]]; then
    TF_VAR_admin_cidrs="${ADMIN_CIDRS}"
  else
    TF_VAR_admin_cidrs="$(printf '["%s/32"]' "$(curl -fsS -m 10 https://checkip.amazonaws.com | tr -d '[:space:]')")"
  fi
  export TF_VAR_admin_cidrs
fi

log() { printf '\n==> %s\n' "$*"; return 0; }
fail() { echo "ERREUR : $*" >&2; exit 1; }
k() { kubectl --context "${CONTEXT}" "$@"; }
tf() { terraform -chdir="${TF_DIR}" "$@"; }

# Session du Learner Lab active (identifiants valables 4 heures au plus).
require_aws_session() {
  aws sts get-caller-identity >/dev/null 2>&1 ||
    fail "identifiants AWS absents ou expirés : relancer le Learner Lab et copier ses identifiants dans ~/.aws/credentials"
}

# retry <essais> <pause en s> <commande...>
retry() {
  local attempts="$1" pause="$2" i
  shift 2
  for ((i = 1; i <= attempts; i++)); do
    "$@" && return 0
    ((i < attempts)) && sleep "${pause}"
  done
  return 1
}
