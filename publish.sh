#!/usr/bin/env bash
# Publish the already-running app through an independent Nginx HTTPS virtual host.
# A temporary Basic Auth gate protects first-account enrollment. Remove it only
# after the intended account has been created and recovery codes are saved.
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
domain="${1:?Usage: bash publish.sh finance.example.com}"
[[ "$domain" =~ ^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$ ]] || { echo "Invalid domain"; exit 1; }
[[ $EUID -eq 0 ]] || { echo "Run as root"; exit 1; }
grep -Fxq "APPFIN_DOMAIN=$domain" .env || { echo "Domain must match existing app configuration"; exit 1; }
port="$(sed -n 's/^APPFIN_HOST_PORT=//p' .env)"
port="${port:-3107}"
[[ "$port" =~ ^[0-9]+$ ]] || exit 1
curl -fsS "http://127.0.0.1:$port/api/health" >/dev/null
conf=/etc/nginx/sites-available/appfincance
link=/etc/nginx/sites-enabled/appfincance
auth=/etc/nginx/appfincance-enrollment.htpasswd
secret=/root/appfincance-enrollment.txt
webroot=/var/www/appfincance-acme
[[ ! -e "$conf" && ! -L "$link" && ! -e "$auth" && ! -e "$secret" ]] || { echo "Existing publication configuration found; refusing to overwrite"; exit 1; }
command -v certbot >/dev/null
nginx -t
install -d -m 0755 "$webroot"
tmp="$(mktemp)"
trap 'rm -f "$tmp"' EXIT
cat > "$tmp" <<EOF
server {
    listen 80;
    server_name $domain;
    location ^~ /.well-known/acme-challenge/ {
        root $webroot;
        try_files \$uri =404;
    }
    location / { return 404; }
}
EOF
install -m 0644 "$tmp" "$conf"
ln -s "$conf" "$link"
if ! nginx -t; then
  rm "$link" "$conf"
  echo "Nginx config rejected; other sites unchanged"
  exit 1
fi
systemctl reload nginx
# Do not expose the app until a valid certificate and enrollment gate exist.
certbot certonly --non-interactive --webroot -w "$webroot" -d "$domain" --cert-name "$domain" --keep-until-expiring
umask 077
password="$(openssl rand -hex 20)"
printf '%s\n' "$password" > "$secret"
hash="$(printf '%s\n' "$password" | openssl passwd -apr1 -stdin)"
printf 'setup:%s\n' "$hash" > "$auth"
chown root:www-data "$auth"
chmod 640 "$auth"
cat > "$tmp" <<EOF
server {
    listen 80;
    server_name $domain;
    location ^~ /.well-known/acme-challenge/ {
        root $webroot;
        try_files \$uri =404;
    }
    location / { return 301 https://\$host\$request_uri; }
}
server {
    listen 443 ssl;
    server_name $domain;
    ssl_certificate /etc/letsencrypt/live/$domain/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/$domain/privkey.pem;
    include /etc/letsencrypt/options-ssl-nginx.conf;
    ssl_dhparam /etc/letsencrypt/ssl-dhparams.pem;
    auth_basic "AppFinance enrollment";
    auth_basic_user_file $auth;
    location / {
        proxy_pass http://127.0.0.1:$port;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$remote_addr;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header Authorization "";
    }
}
EOF
cp "$conf" "$conf.http-only"
install -m 0644 "$tmp" "$conf"
if ! nginx -t; then
  cp "$conf.http-only" "$conf"
  echo "TLS config rejected; app remains private"
  exit 1
fi
systemctl reload nginx
# Test via local virtual host using the real, verified domain and certificate.
code="$(curl -sS -o /dev/null -w '%{http_code}' --resolve "$domain:443:127.0.0.1" "https://$domain/api/health")"
[[ "$code" == 401 ]] || { echo "Unexpected unauthenticated HTTP status: $code"; exit 1; }
curl -fsS --resolve "$domain:443:127.0.0.1" -u "setup:$password" "https://$domain/api/health" >/dev/null
unset password hash
echo "APPFIN_HTTPS_OK: https://$domain (enrollment gate active)"
echo "Temporary setup password stored securely at $secret; distribute only to the intended user."
