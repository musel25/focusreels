# Deploy FocusReels to the VPS

FocusReels runs at `https://focusreels.musel.dev/` on `my-vps`:

- **Frontend:** Static Vite build under `/var/www/focusreels/current` (atomic symlink to `releases/<commit>`).
- **API:** Standalone Node.js Hono bundle under `/opt/focusreels-api/current/server.mjs`, managed by `focusreels-api.service` on `127.0.0.1:8787`.
- **Reverse proxy:** Dedicated nginx site at `/etc/nginx/sites-available/focusreels.musel.dev` with Let's Encrypt TLS.

## First-Time Domain Setup

1. Ensure the DNS `A` record for `focusreels.musel.dev` points to the VPS IPv4 address.
2. Run:

```sh
./scripts/setup-domain.sh
```

## Deploy a Release

From a clean, pushed branch:

```sh
./scripts/deploy.sh
```

The script verifies `lint`, `typecheck`, `test`, and `build`, uploads the Vite site and standalone API bundle, verifies SHA-256 checksums, restarts `focusreels-api.service`, checks `nginx -t`, and verifies `https://focusreels.musel.dev/` and `https://focusreels.musel.dev/api/health`. On any error, it rolls back the previous symlinks and configuration.

## Optional Server AI Keys

To provide server-side fallback keys (so users do not need to enter keys in the browser), create `/etc/focusreels-api/env` on the VPS with permissions `0600` (owned by `root:root`) and restart the service:

```sh
GEMINI_API_KEY=...
OPENAI_API_KEY=...
```

```sh
ssh my-vps 'sudo systemctl restart focusreels-api.service'
```

## Operations

```sh
ssh my-vps 'sudo systemctl status focusreels-api.service --no-pager'
ssh my-vps 'sudo journalctl -u focusreels-api.service -n 50 --no-pager'
curl -fsS https://focusreels.musel.dev/api/health
```
