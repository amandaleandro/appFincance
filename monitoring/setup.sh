#!/usr/bin/env bash
# Prepara o monitoramento na VPS. Rode na raiz do repositório:
#   bash monitoring/setup.sh grafana.seudominio.com.br
# Gera as senhas sozinho e grava só em .env e monitoring/secrets (nunca no Git).
# O token do Telegram dos alertas (opcional) é pedido sem aparecer na tela.
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
domain="${1:?Uso: bash monitoring/setup.sh grafana.seudominio.com.br}"
[[ "$domain" =~ ^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$ ]] || { echo "Domínio inválido"; exit 1; }
[[ -f .env ]] || { echo "Não achei .env: rode primeiro o deploy do app."; exit 1; }
umask 077
mkdir -p monitoring/secrets
chmod 700 monitoring/secrets

setenv() { # setenv CHAVE VALOR (só cria se ainda não existe, para não trocar senha já em uso)
  grep -q "^$1=" .env || printf '%s=%s\n' "$1" "$2" >> .env
}
setenv METRICS_TOKEN "$(openssl rand -hex 24)"
setenv GRAFANA_ADMIN_PASSWORD "$(openssl rand -hex 16)"
setenv MONITOR_DB_PASSWORD "$(openssl rand -hex 24)"
setenv GRAFANA_HOST_PORT 3108
if grep -q '^GRAFANA_DOMAIN=' .env; then sed -i "s|^GRAFANA_DOMAIN=.*|GRAFANA_DOMAIN=$domain|" .env; else printf 'GRAFANA_DOMAIN=%s\n' "$domain" >> .env; fi
chmod 600 .env

# O Prometheus (usuário "nobody") precisa ler o arquivo; a pasta 700 já barra outros usuários do servidor.
sed -n 's/^METRICS_TOKEN=//p' .env | head -n1 | tr -d '\n' > monitoring/secrets/metrics_token
chmod 644 monitoring/secrets/metrics_token

chat=""
read -rp "ID do seu chat no Telegram para receber alertas (Enter para pular): " chat
if [[ -n "$chat" ]]; then
  [[ "$chat" =~ ^-?[0-9]{5,15}$ ]] || { echo "ID inválido (só números)."; exit 1; }
  token="$(sed -n 's/^TELEGRAM_BOT_TOKEN=//p' .env | head -n1)"
  if [[ -z "$token" ]]; then read -rsp "Token do bot (não aparece na tela): " token; echo; fi
  printf '%s' "$token" > monitoring/secrets/telegram_token; chmod 644 monitoring/secrets/telegram_token
  sed "s/__CHAT_ID__/$chat/" monitoring/alertmanager/alertmanager.yml.tmpl > monitoring/alertmanager/alertmanager.yml
  unset token
else
  : > monitoring/secrets/telegram_token; chmod 644 monitoring/secrets/telegram_token
  cp monitoring/alertmanager/alertmanager.sem-telegram.yml.tmpl monitoring/alertmanager/alertmanager.yml
  echo "Sem Telegram: os alertas aparecem só no Grafana."
fi
chmod 644 monitoring/alertmanager/alertmanager.yml

echo "Criando o usuário somente-leitura do banco para as métricas..."
docker compose -f compose.prod.yml exec -T db psql -U app_owner -d appfin -v ON_ERROR_STOP=1 \
  -v pw="$(sed -n 's/^MONITOR_DB_PASSWORD=//p' .env | head -n1)" <<'SQL'
select format('create role appfin_monitor login password %L', :'pw')
  where not exists (select 1 from pg_roles where rolname = 'appfin_monitor') \gexec
select format('alter role appfin_monitor with password %L', :'pw') \gexec
grant pg_monitor to appfin_monitor;
SQL

compose=(docker compose -f compose.prod.yml -f compose.monitoring.yml)
"${compose[@]}" config --quiet
"${compose[@]}" up -d --build
echo
echo "Pronto. Grafana local: http://127.0.0.1:$(sed -n 's/^GRAFANA_HOST_PORT=//p' .env | head -n1)"
echo "Usuário: admin. Senha: está em .env (GRAFANA_ADMIN_PASSWORD). Veja com:  grep ^GRAFANA_ADMIN_PASSWORD .env"
echo "Falta o proxy reverso do subdomínio (veja docs/MONITORAMENTO.md)."
