#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

host=my-vps
domain=focusreels.musel.dev
url="https://${domain}"
ssh_opts=(-o BatchMode=yes -o ConnectTimeout=10)

fail() {
  printf '%s\n' "$*" >&2
  exit 1
}

[[ $# -eq 0 ]] || fail 'Usage: scripts/deploy.sh'
[[ -z $(git status --porcelain) ]] || fail 'Commit and push all changes before deployment.'

release=$(git rev-parse HEAD)
upstream=$(git rev-parse --symbolic-full-name '@{upstream}') ||
  fail 'Push this branch to origin and set its upstream before deployment.'
[[ "$upstream" == refs/remotes/origin/* ]] || fail 'This branch must track a branch on origin.'
remote_ref="refs/heads/${upstream#refs/remotes/origin/}"
remote_head=$(git ls-remote --exit-code origin "$remote_ref") || fail "Cannot read $remote_ref on origin."
[[ "${remote_head%%$'\t'*}" == "$release" ]] || fail 'Local HEAD must match the branch on origin.'

npm run lint
npm run typecheck
npm test
npm run build
[[ -z $(git status --porcelain) && $(git rev-parse HEAD) == "$release" ]] ||
  fail 'The checkout changed during build and checks.'

dist_dir=apps/web/dist
server_bundle=apps/web/dist-server/server.mjs
nginx_src=deploy/nginx-focusreels.musel.dev.conf
unit_src=deploy/focusreels-api.service

[[ -f "$dist_dir/index.html" ]] || fail "Missing frontend build: $dist_dir/index.html"
[[ -f "$server_bundle" ]] || fail "Missing server bundle: $server_bundle"
[[ -f "$nginx_src" ]] || fail "Missing nginx config: $nginx_src"
[[ -f "$unit_src" ]] || fail "Missing systemd unit: $unit_src"

asset=$(sed -nE 's#.*src="/(assets/[^"]+\.js)".*#\1#p' "$dist_dir/index.html")
[[ "$asset" =~ ^assets/[[:alnum:]_.-]+\.js$ && -f "$dist_dir/$asset" ]] ||
  fail 'Cannot find the Vite entry script in apps/web/dist/index.html.'

index_hash=$(sha256sum < "$dist_dir/index.html")
asset_hash=$(sha256sum < "$dist_dir/$asset")
server_hash=$(sha256sum < "$server_bundle")

local_work=$(mktemp -d)
remote_work=
cleanup() {
  rm -rf -- "$local_work"
  if [[ -n "$remote_work" ]]; then
    ssh "${ssh_opts[@]}" "$host" rm -rf -- "$remote_work" || true
  fi
}
trap cleanup EXIT

tar -C "$dist_dir" -czf "$local_work/dist.tar.gz" .
upload_dir=$(ssh "${ssh_opts[@]}" "$host" 'mktemp -d /tmp/focusreels.XXXXXXXX')
[[ "$upload_dir" =~ ^/tmp/focusreels\.[[:alnum:]]{8}$ ]] || fail 'Unexpected upload directory.'
remote_work=$upload_dir

scp "${ssh_opts[@]}" \
  "$local_work/dist.tar.gz" \
  "$server_bundle" \
  "$nginx_src" \
  "$unit_src" \
  "$host:$remote_work/"

ssh "${ssh_opts[@]}" "$host" sudo -n bash -s -- \
  "$release" \
  "$remote_work" \
  "$asset" \
  "${index_hash%% *}" \
  "${asset_hash%% *}" \
  "${server_hash%% *}" <<'REMOTE'
set -euo pipefail

release=$1
work=$2
asset=$3
index_hash=$4
asset_hash=$5
server_hash=$6

web_base=/var/www/focusreels
web_target="$web_base/releases/$release"
web_current="$web_base/current"

api_base=/opt/focusreels-api
api_target="$api_base/releases/$release"
api_current="$api_base/current"

site=/etc/nginx/sites-available/focusreels.musel.dev
enabled=/etc/nginx/sites-enabled/focusreels.musel.dev
unit=focusreels-api.service
unit_file="/etc/systemd/system/$unit"
cert=/etc/letsencrypt/live/focusreels.musel.dev/fullchain.pem
url=https://focusreels.musel.dev

fail() {
  printf '%s\n' "$*" >&2
  exit 1
}

[[ "$release" =~ ^[[:xdigit:]]{40}$ && "$work" =~ ^/tmp/focusreels\.[[:alnum:]]{8}$ &&
   "$asset" =~ ^assets/[[:alnum:]_.-]+\.js$ && "$index_hash" =~ ^[[:xdigit:]]{64}$ &&
   "$asset_hash" =~ ^[[:xdigit:]]{64}$ && "$server_hash" =~ ^[[:xdigit:]]{64}$ ]] ||
  fail 'Invalid release parameters.'
[[ -f "$cert" ]] || fail 'TLS certificate missing. Run scripts/setup-domain.sh first.'

install -d -m 0755 "$web_base" "$web_base/releases" "$web_base/backups"
install -d -m 0755 "$api_base" "$api_base/releases"

exec 9>"$web_base/deploy.lock"
flock -x -w 30 9 || fail 'Another deployment holds the lock.'

prev_web=$(readlink "$web_current" 2>/dev/null || true)
prev_api=$(readlink "$api_current" 2>/dev/null || true)
backup=$(mktemp -d "$web_base/backups/$release.XXXXXXXX")
[[ -e "$site" ]] && cp -p -- "$site" "$backup/site.conf"
[[ -e "$unit_file" ]] && cp -p -- "$unit_file" "$backup/unit.service"

web_changed=0
api_changed=0
unit_changed=0
site_changed=0

switch_link() {
  local base=$1 target=$2 link=$3
  ln -sfn -- "$target" "$base/.current.$$" && mv -Tf -- "$base/.current.$$" "$link"
}

rollback() {
  local status=$?
  trap - EXIT
  if (( status != 0 )); then
    set +e
    if (( web_changed )) && [[ -n "$prev_web" ]]; then
      switch_link "$web_base" "$prev_web" "$web_current"
    fi
    if (( api_changed )) && [[ -n "$prev_api" ]]; then
      switch_link "$api_base" "$prev_api" "$api_current"
    fi
    if (( unit_changed )) && [[ -f "$backup/unit.service" ]]; then
      install -m 0644 "$backup/unit.service" "$unit_file"
      systemctl daemon-reload
    fi
    if (( api_changed || unit_changed )); then
      systemctl restart "$unit"
    fi
    if (( site_changed )) && [[ -f "$backup/site.conf" ]]; then
      install -m 0644 "$backup/site.conf" "$site"
      nginx -t && systemctl reload nginx
    fi
  fi
  exit "$status"
}
trap rollback EXIT

# 1. Stage API bundle and verify integrity.
api_stage=$(mktemp -d "$api_base/releases/.stage.XXXXXXXX")
install -m 0644 "$work/server.mjs" "$api_stage/server.mjs"
printf '%s  %s\n' "$server_hash" "$api_stage/server.mjs" | sha256sum -c --status -
rm -rf -- "$api_target"
mv -- "$api_stage" "$api_target"
chmod 0755 "$api_target"

if [[ ! -e "$unit_file" ]] || ! cmp -s "$work/focusreels-api.service" "$unit_file"; then
  install -m 0644 "$work/focusreels-api.service" "$unit_file"
  unit_changed=1
  systemctl daemon-reload
fi

api_changed=1
switch_link "$api_base" "releases/$release" "$api_current"
systemctl enable "$unit" >/dev/null 2>&1 || true
systemctl restart "$unit"

api_ready=0
for _ in {1..15}; do
  if curl -fsS --max-time 3 http://127.0.0.1:8787/api/health | grep -Fq '"ok":true'; then
    api_ready=1
    break
  fi
  sleep 1
done
(( api_ready )) || fail 'FocusReels API failed its local health check.'

# 2. Stage static frontend and verify integrity.
web_stage=$(mktemp -d "$web_base/releases/.stage.XXXXXXXX")
tar -xzf "$work/dist.tar.gz" -C "$web_stage"
chmod -R a+rX "$web_stage"
printf '%s  %s\n%s  %s\n' "$index_hash" "$web_stage/index.html" "$asset_hash" "$web_stage/$asset" |
  sha256sum -c --status -
rm -rf -- "$web_target"
mv -- "$web_stage" "$web_target"

if [[ -e "$site" ]] && ! grep -Fq '# FocusReels dedicated host' "$site"; then
  fail 'Existing nginx site config does not belong to FocusReels.'
fi
if [[ ! -e "$site" ]] || ! cmp -s "$work/nginx-focusreels.musel.dev.conf" "$site"; then
  install -m 0644 "$work/nginx-focusreels.musel.dev.conf" "$site"
  ln -sfn "$site" "$enabled"
  site_changed=1
fi

nginx -t
web_changed=1
switch_link "$web_base" "releases/$release" "$web_current"
if (( site_changed )); then
  systemctl reload nginx
fi

# 3. Verify public HTTPS frontend and API.
check_live() {
  curl -fsS --max-time 10 "$url/" -o "$work/live.html" || return 1
  curl -fsS --max-time 10 "$url/$asset" -o "$work/live.js" || return 1
  printf '%s  %s\n%s  %s\n' "$index_hash" "$work/live.html" "$asset_hash" "$work/live.js" |
    sha256sum -c --status - || return 1
  curl -fsS --max-time 10 "$url/api/health" | grep -Fq '"ok":true' || return 1
}

for _ in {1..5}; do
  if check_live; then
    trap - EXIT
    printf 'Deployed %s to %s\n' "$release" "$url"
    exit 0
  fi
  sleep 1
done

fail 'Public HTTPS verification failed after activation.'
REMOTE

printf 'Live: %s/\n' "$url"
