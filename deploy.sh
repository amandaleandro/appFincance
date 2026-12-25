#!/usr/bin/env bash
# Run on the VPS from the repository root. No reverse proxy is changed.
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
domain="${1:?Usage: bash deploy.sh finance.example.com}"
[[ "$domain" =~ ^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$ ]] || { echo "Invalid domain"; exit 1; }
command -v docker >/dev/null
docker compose version >/dev/null
command -v openssl >/dev/null
command -v curl >/dev/null
umask 077
if [[ ! -f .env ]]; then
  owner="$(openssl rand -hex 32)"
  runtime="$(openssl rand -hex 32)"
  { printf 'APPFIN_DOMAIN=%s\n' "$domain"
    printf 'APPFIN_DB_OWNER_PASSWORD=%s\n' "$owner"
    printf 'APPFIN_DB_RUNTIME_PASSWORD=%s\n' "$runtime"
    printf 'APPFIN_HOST_PORT=3107\n'
  } > .env
  unset owner runtime
else
  grep -Fxq "APPFIN_DOMAIN=$domain" .env || { echo "Existing .env has a different domain; refusing to modify it"; exit 1; }
fi
chmod 600 .env
compose=(docker compose -f compose.prod.yml)
# Se o monitoramento do servidor está instalado, o app continua na rede dele depois de cada deploy.
if [[ -f compose.monitoring.yml ]] && docker network inspect monitoring >/dev/null 2>&1; then
  compose+=(-f compose.monitoring.yml)
fi
"${compose[@]}" config --quiet
"${compose[@]}" up -d --build
port="$(sed -n 's/^APPFIN_HOST_PORT=//p' .env)"
port="${port:-3107}"
for i in {1..60}; do
  if curl --fail --silent --show-error "http://127.0.0.1:$port/api/health" >/dev/null 2>&1; then
    echo "APPFIN_HEALTH_OK port=$port (local only)"
    "${compose[@]}" ps
    exit 0
  fi
  sleep 3
done
"${compose[@]}" ps -a
echo "Local health check failed; inspect app and migration logs before exposing."
exit 1
