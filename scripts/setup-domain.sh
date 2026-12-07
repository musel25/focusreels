#!/usr/bin/env bash
# Provision only focusreels.musel.dev on my-vps. DNS must already point to the VPS.
set -euo pipefail

ssh -o BatchMode=yes -o ConnectTimeout=10 my-vps bash -s <<'REMOTE'
set -euo pipefail

config=/etc/nginx/sites-available/focusreels.musel.dev
enabled=/etc/nginx/sites-enabled/focusreels.musel.dev

if [[ -e "$config" ]] && ! grep -Fq '# FocusReels dedicated host' "$config"; then
  echo 'The domain configuration belongs to another application.' >&2
  exit 1
fi

if [[ ! -e "$config" ]]; then
  temp=$(mktemp)
  cat > "$temp" <<'HTTP'
# FocusReels dedicated host
server {
    listen 80;
    listen [::]:80;
    server_name focusreels.musel.dev;
    location /.well-known/acme-challenge/ { root /var/www/html; }
    location / { return 503 "FocusReels: preparing initial release.\n"; }
}
HTTP
  sudo -n install -m 0644 "$temp" "$config"
  rm -f "$temp"
  sudo -n ln -sfn "$config" "$enabled"
  if ! sudo -n nginx -t; then
    sudo -n rm -f "$enabled" "$config"
    exit 1
  fi
  sudo -n systemctl reload nginx
fi

sudo -n certbot certonly --webroot -w /var/www/html \
  -d focusreels.musel.dev --non-interactive --keep-until-expiring
REMOTE
