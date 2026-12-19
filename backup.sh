#!/usr/bin/env bash
# Backup do Postgres. Rode na VPS, na pasta do repositório:
#   bash backup.sh                 # gera backups/appfin-AAAA-MM-DD_HHMM.sql.gz
#   bash backup.sh --restore ARQ   # restaura (APAGA o banco atual)
# Agendar todo dia às 3h (crontab -e):
#   0 3 * * * cd /opt/appfincance/appFincance && bash backup.sh >> backups/backup.log 2>&1
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
compose=(docker compose -f compose.prod.yml)
keep="${APPFIN_BACKUP_KEEP:-14}"
umask 077
mkdir -p backups

if [[ "${1:-}" == "--restore" ]]; then
  file="${2:?Uso: bash backup.sh --restore backups/arquivo.sql.gz}"
  [[ -f "$file" ]] || { echo "Arquivo não encontrado: $file"; exit 1; }
  read -r -p "Isso APAGA o banco atual e volta para $file. Digite SIM para continuar: " ok
  [[ "$ok" == "SIM" ]] || { echo "Cancelado."; exit 1; }
  "${compose[@]}" stop app 2>/dev/null || true
  "${compose[@]}" exec -T db psql -U app_owner -d postgres -v ON_ERROR_STOP=1 \
    -c "drop database if exists appfin with (force)" -c "create database appfin owner app_owner"
  gunzip -c "$file" | "${compose[@]}" exec -T db psql -U app_owner -d appfin -v ON_ERROR_STOP=1 -q
  "${compose[@]}" up -d
  echo "Restaurado de $file"
  exit 0
fi

out="backups/appfin-$(date +%Y-%m-%d_%H%M).sql.gz"
tmp="$out.partial"
"${compose[@]}" exec -T db pg_dump -U app_owner -d appfin --clean --if-exists | gzip -9 > "$tmp"
[[ -s "$tmp" ]] || { rm -f "$tmp"; echo "Backup vazio, abortado"; exit 1; }
gunzip -t "$tmp"
mv "$tmp" "$out"
# mantém só os últimos N
ls -1t backups/appfin-*.sql.gz 2>/dev/null | tail -n +$((keep + 1)) | xargs -r rm -f --
echo "$(date -Is) ok $out ($(du -h "$out" | cut -f1))"
