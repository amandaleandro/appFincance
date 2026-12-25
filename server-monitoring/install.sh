#!/usr/bin/env bash
# Instala (ou atualiza) o monitoramento do servidor em /opt/monitoring.
# Rode como root, na raiz do repositório do app financeiro:
#   bash server-monitoring/install.sh grafana.a2ytecnologia.com.br
# Pode rodar de novo para atualizar: senhas e segredos existentes são mantidos.
# Segredos ficam só em /opt/monitoring (.env e secrets/), nunca no Git.
set -euo pipefail
repo="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
src="$repo/server-monitoring"
dest="${MONITORING_DIR:-/opt/monitoring}"
domain="${1:?Uso: bash server-monitoring/install.sh grafana.seudominio.com.br}"
[[ "$domain" =~ ^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$ ]] || { echo "Domínio inválido"; exit 1; }
cd "$repo"
[[ -f .env ]] || { echo "Não achei .env do app em $repo: rode primeiro o deploy do app."; exit 1; }
command -v docker >/dev/null && docker compose version >/dev/null
umask 077

envget() { sed -n "s/^$1=//p" "$2" | head -n1; }
envset() { # envset ARQUIVO CHAVE VALOR (só cria se não existir)
  if [[ -z "$(envget "$2" "$1")" ]]; then
    if grep -q "^$2=" "$1" 2>/dev/null; then
      sed -i "/^$2=/d" "$1"
    fi
    printf '%s=%s\n' "$2" "$3" >> "$1"
  fi
}

echo "1/5 Rede e credenciais do app financeiro"
docker network inspect monitoring >/dev/null 2>&1 || docker network create monitoring >/dev/null
envset .env METRICS_TOKEN "$(openssl rand -hex 24)"
envset .env MONITOR_DB_PASSWORD "$(openssl rand -hex 24)"
chmod 600 .env
docker compose -f compose.prod.yml exec -T db psql -U app_owner -d appfin -v ON_ERROR_STOP=1 \
  -v pw="$(envget MONITOR_DB_PASSWORD .env)" <<'SQL'
select format('create role appfin_monitor login password %L', :'pw')
  where not exists (select 1 from pg_roles where rolname = 'appfin_monitor') \gexec
select format('alter role appfin_monitor with password %L', :'pw') \gexec
grant pg_monitor to appfin_monitor;
SQL

echo "2/5 App entra na rede do monitoramento (reinicia o app por alguns segundos)"
# --remove-orphans remove o Grafana/Prometheus antigos que viviam junto do app e libera a porta do Grafana.
docker compose -f compose.prod.yml -f compose.monitoring.yml up -d --remove-orphans

echo "3/5 Arquivos em $dest"
mkdir -p "$dest/secrets"
chmod 700 "$dest" "$dest/secrets"
cp "$src/compose.yml" "$dest/compose.yml"
keepdir="$(mktemp -d "$dest/.sites.XXXXXXXX")"
trap 'rm -rf -- "$keepdir"' EXIT
for d in prometheus blackbox grafana; do
  mkdir -p "$dest/$d"
  # Os sites vigiados são seus: não sobrescreve se já existir.
  if [[ "$d" == prometheus && -f "$dest/prometheus/targets/sites.yml" ]]; then
    cp "$dest/prometheus/targets/sites.yml" "$keepdir/sites.yml.keep"
  fi
  cp -r "$src/$d/." "$dest/$d/"
  [[ -f "$keepdir/sites.yml.keep" ]] && { cp "$keepdir/sites.yml.keep" "$dest/prometheus/targets/sites.yml"; rm -f "$keepdir/sites.yml.keep"; }
done
mkdir -p "$dest/alertmanager"
cp "$src"/alertmanager/*.tmpl "$dest/alertmanager/"

echo "4/5 Senhas e alertas"
[[ -f "$dest/.env" ]] || : > "$dest/.env"
chmod 600 "$dest/.env"
pw="$(envget GRAFANA_ADMIN_PASSWORD "$dest/.env")"
[[ -n "$pw" ]] || pw="$(envget GRAFANA_ADMIN_PASSWORD .env)"   # mantém a senha que você já usa
[[ -n "$pw" ]] || pw="$(openssl rand -hex 16)"
envset "$dest/.env" GRAFANA_ADMIN_PASSWORD "$pw"
unset pw
envset "$dest/.env" GRAFANA_HOST_PORT 3108
if grep -q '^GRAFANA_DOMAIN=' "$dest/.env"; then sed -i "s|^GRAFANA_DOMAIN=.*|GRAFANA_DOMAIN=$domain|" "$dest/.env"; else printf 'GRAFANA_DOMAIN=%s\n' "$domain" >> "$dest/.env"; fi

# O Prometheus (usuário "nobody") precisa ler os segredos; a pasta 700 já barra outros usuários do servidor.
envget METRICS_TOKEN .env | tr -d '\n' > "$dest/secrets/appfin_metrics_token"
chmod 644 "$dest/secrets/appfin_metrics_token"

chat=""
for f in "$dest/alertmanager/alertmanager.yml" "$repo/monitoring/alertmanager/alertmanager.yml"; do
  [[ -z "$chat" && -f "$f" ]] && chat="$(sed -n 's/^ *chat_id: *//p' "$f" | head -n1)"
done
if [[ -z "$chat" ]]; then
  read -rp "ID do seu chat no Telegram para receber alertas (Enter para pular): " chat
fi
if [[ -n "$chat" ]]; then
  [[ "$chat" =~ ^-?[0-9]{5,15}$ ]] || { echo "ID inválido (só números)."; exit 1; }
  token="$(envget TELEGRAM_BOT_TOKEN .env)"
  if [[ -z "$token" ]]; then read -rsp "Token do bot (não aparece na tela): " token; echo; fi
  printf '%s' "$token" > "$dest/secrets/telegram_token"
  sed "s/__CHAT_ID__/$chat/" "$dest/alertmanager/alertmanager.yml.tmpl" > "$dest/alertmanager/alertmanager.yml"
  unset token
else
  : > "$dest/secrets/telegram_token"
  cp "$dest/alertmanager/alertmanager.sem-telegram.yml.tmpl" "$dest/alertmanager/alertmanager.yml"
  echo "Sem Telegram: os alertas aparecem só no Grafana."
fi
chmod 644 "$dest/secrets/telegram_token" "$dest/alertmanager/alertmanager.yml"

echo "5/5 Subindo o monitoramento"
cd "$dest"
docker compose config --quiet
docker compose up -d --remove-orphans
docker compose up -d --force-recreate prometheus alertmanager >/dev/null  # relê configs e segredos
echo
echo "Pronto. Grafana local: http://127.0.0.1:$(envget GRAFANA_HOST_PORT .env)"
echo "Usuário: admin. Senha: grep ^GRAFANA_ADMIN_PASSWORD $dest/.env"
echo "Sites vigiados: edite $dest/prometheus/targets/sites.yml (vale em ~1 minuto, sem reiniciar)."
