#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
cp "$root/backup.sh" "$tmp/"
cd "$tmp"
mkdir bin
export APPFIN_BACKUP_KEY_FILE="$tmp/key"
unset APPFIN_BACKUP_REMOTE
openssl rand -base64 48 > "$APPFIN_BACKUP_KEY_FILE"
cat > bin/docker <<'MOCK'
#!/usr/bin/env bash
set -euo pipefail
[[ "$*" == *"pg_dump"* ]] || exit 2
for i in {1..6}; do
  printf 'CREATE TABLE test_%s (id integer);\n' "$i"
done
MOCK
chmod +x bin/docker
export PATH="$tmp/bin:$PATH"
bash -n backup.sh
bash backup.sh
shopt -s nullglob
files=(backups/*.enc)
[[ ${#files[@]} -eq 1 ]]
partials=(backups/*.partial)
[[ ${#partials[@]} -eq 0 ]]
bash backup.sh --check "${files[0]}"
cp "${files[0]}" test.enc.partial
bash backup.sh --check test.enc.partial
openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass "file:$APPFIN_BACKUP_KEY_FILE" -in "${files[0]}" > legacy.sql.gz
bash backup.sh --check legacy.sql.gz
printf 'invalid' > corrupt.enc
if bash backup.sh --check corrupt.enc; then
  echo 'Corrupt backup accepted' >&2; exit 1
fi
printf 'CREATE TABLE only_one (id integer);\n' | gzip > incomplete.sql.gz
if bash backup.sh --check incomplete.sql.gz; then
  echo 'Incomplete backup accepted' >&2; exit 1
fi
openssl rand -base64 48 > wrong.key
if APPFIN_BACKUP_KEY_FILE="$tmp/wrong.key" bash backup.sh --check "${files[0]}"; then
  echo 'Wrong key accepted' >&2; exit 1
fi
echo 'Backup regression tests passed'
