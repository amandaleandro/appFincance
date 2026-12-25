#!/usr/bin/env bash
# Backup do Postgres, criptografado. Rode na VPS, na pasta do repositório:
#   bash backup.sh                 # gera backups/appfin-AAAA-MM-DD_HHMM.sql.gz.enc
#   bash backup.sh --restore ARQ   # restaura (APAGA o banco atual)
#   bash backup.sh --check ARQ     # confere se o arquivo abre (não mexe no banco)
# Agendar todo dia às 3h (crontab -e):
#   0 3 * * * cd /opt/appfincance/appFincance && bash backup.sh >> backups/backup.log 2>&1
#
# Criptografia: a chave fica em um arquivo FORA do repositório (padrão /root/.appfin-backup.key,
# criado na primeira execução). GUARDE UMA CÓPIA da chave em outro lugar (gerenciador de senhas):
# sem ela, os backups não abrem. Mude o caminho com APPFIN_BACKUP_KEY_FILE.
# Cópia para fora da VPS (opcional): APPFIN_BACKUP_REMOTE="usuario@servidor:/pasta" (usa scp, por chave SSH).
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
compose=(docker compose -f compose.prod.yml)
keep="${APPFIN_BACKUP_KEEP:-14}"
keyfile="${APPFIN_BACKUP_KEY_FILE:-/root/.appfin-backup.key}"
umask 077
mkdir -p backups

command -v openssl >/dev/null || { echo "openssl não encontrado"; exit 1; }
if [[ ! -f "$keyfile" ]]; then
  openssl rand -base64 48 > "$keyfile"
  chmod 600 "$keyfile"
  echo "Chave de backup criada em $keyfile. GUARDE UMA CÓPIA em outro lugar: sem ela os backups não abrem."
fi

decrypt() { # arquivo -> sql na saída padrão (aceita .enc e o formato antigo .gz)
  if [[ "$1" == *.enc || "$1" == *.enc.partial ]]; then
    openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass "file:$keyfile" -in "$1" | gunzip -c
  else
    gunzip -c "$1"
  fi
}

if [[ "${1:-}" == "--check" ]]; then
  file="${2:?Uso: bash backup.sh --check backups/arquivo}"
  [[ -f "$file" ]] || { echo "Arquivo não encontrado: $file"; exit 1; }
  lines="$(decrypt "$file" | awk '/^CREATE TABLE/{n++} END{print n+0}')" || { echo "Falha ao decifrar ou descompactar backup"; exit 1; }
  [[ "$lines" -ge 5 ]] || { echo "Backup parece incompleto ($lines tabelas)"; exit 1; }
  echo "OK: $file abre e tem $lines tabelas."
  exit 0
fi

if [[ "${1:-}" == "--restore" ]]; then
  file="${2:?Uso: bash backup.sh --restore backups/arquivo}"
  [[ -f "$file" ]] || { echo "Arquivo não encontrado: $file"; exit 1; }
  read -r -p "Isso APAGA o banco atual e volta para $file. Digite SIM para continuar: " ok
  [[ "$ok" == "SIM" ]] || { echo "Cancelado."; exit 1; }
  "${compose[@]}" stop app 2>/dev/null || true
  "${compose[@]}" exec -T db psql -U app_owner -d postgres -v ON_ERROR_STOP=1 \
    -c "drop database if exists appfin with (force)" -c "create database appfin owner app_owner"
  decrypt "$file" | "${compose[@]}" exec -T db psql -U app_owner -d appfin -v ON_ERROR_STOP=1 -q
  "${compose[@]}" up -d
  echo "Restaurado de $file"
  exit 0
fi

out="backups/appfin-$(date +%Y-%m-%d_%H%M).sql.gz.enc"
tmp="$out.partial"
"${compose[@]}" exec -T db pg_dump -U app_owner -d appfin --clean --if-exists \
  | gzip -9 \
  | openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt -pass "file:$keyfile" -out "$tmp"
[[ -s "$tmp" ]] || { rm -f "$tmp"; echo "Backup vazio, abortado"; exit 1; }
# confere que dá para abrir antes de aceitar o backup
tables="$(decrypt "$tmp" | awk '/^CREATE TABLE/{n++} END{print n+0}')" || { rm -f "$tmp"; echo "Falha ao decifrar ou descompactar backup"; exit 1; }
[[ "$tables" -ge 5 ]] || { rm -f "$tmp"; echo "Backup não abriu direito ($tables tabelas), abortado"; exit 1; }
mv "$tmp" "$out"
# mantém só os últimos N
ls -1t backups/appfin-*.sql.gz* 2>/dev/null | tail -n +$((keep + 1)) | xargs -r rm -f --
echo "$(date -Is) ok $out ($(du -h "$out" | cut -f1), $tables tabelas)"

if [[ -n "${APPFIN_BACKUP_REMOTE:-}" ]]; then
  if scp -q -o BatchMode=yes -o ConnectTimeout=20 "$out" "$APPFIN_BACKUP_REMOTE/"; then
    echo "$(date -Is) copiado para $APPFIN_BACKUP_REMOTE"
  else
    echo "$(date -Is) ATENÇÃO: não consegui copiar para $APPFIN_BACKUP_REMOTE"
  fi
fi
