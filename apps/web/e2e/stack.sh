#!/usr/bin/env bash
# Pile des tests de bout en bout : ./e2e/stack.sh up | down
# « down » supprime les volumes du projet collector-e2e, jamais ceux du développement.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "${here}/../../.." && pwd)"
set -a
# shellcheck source=e2e.env
source "${here}/e2e.env"
set +a

compose=(docker compose -f "${root}/docker-compose.yml" -p "${COMPOSE_PROJECT_NAME}")
case "${1:-}" in
  up) "${compose[@]}" up -d --wait --wait-timeout 300 ;;
  down) "${compose[@]}" down -v --remove-orphans ;;
  *)
    echo "Usage : ${0} up|down" >&2
    exit 2
    ;;
esac
