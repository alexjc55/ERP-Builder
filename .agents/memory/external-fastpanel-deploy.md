---
name: External FastPanel/Beget deploy
description: How the ERP is deployed to the external Debian/FastPanel server (erp.davidov-k.co.il) and the quirks that will bite again.
---

# External deploy: erp.davidov-k.co.il (Beget shared server, FastPanel)

Production runs OUTSIDE Replit on Debian with FastPanel. The replacement now uses the standard site directory `~/www/erp.davidov-k.co.il` under its own site user, not the old server's user. The initial `~/apps/erp` placement was superseded to support standard site backups.

## Replacement server OS choice

During recovery, the user confirmed that domain email is not used. The main website also exists but its restoration can wait; restoring the ERP subdomain is the priority.

**Why:** DNS migration should not be blocked on restoring unused email services or the non-critical main website.

**How to apply:** prepare ERP DNS and HTTPS first, explicitly distinguish DNS delegation from restoring the main site's content, and avoid treating stale mail records as a required mail migration.

For recovery after the provider outage, the user reports no other code backup beyond files available in this workspace and GitHub. They want the database and database user created through FastPanel and associated with the site, not manually through SQL/CLI.

**Why:** recovery must not assume an accessible old server or an additional full filesystem backup.

**How to apply:** the user subsequently selected the GitHub version without unfinished CRM as the recovery baseline, with missing manual production fixes reapplied selectively. Compare that baseline before adapting patches; the old archive-specific installer is not automatically compatible. Do not deploy the newer CRM workspace wholesale. Confirm availability of uploaded documents and original encryption settings separately; code and a database dump do not establish their recoverability.

The user chose Debian 12 with FastPanel for the replacement VPS after the old provider incident, rather than Ubuntu or a panel-free setup.

**Why:** retaining FastPanel is the user's priority, despite the shorter remaining Debian 12 support window and the panel's lag behind new OS releases.

**How to apply:** use a clean Debian 12 installation for this recovery; do not assume the old server's address or paths identify the replacement. Plan OS migration before Debian 12 LTS ends on 30 June 2028, checking panel compatibility first.

## Isolated production hotfixes while CRM is pending

Backport production fixes onto a fresh server source archive, not by replacing shared files with workspace versions. The user explicitly requires keeping the pending CRM changes off production.

**Why:** record routes, generated API contracts and shared editors contain unrelated CRM changes; copying a whole workspace file silently deploys them.

**How to apply:** preserve the server baseline, adapt only requested changes, regenerate contracts from that baseline's spec, build/test the isolated copy, and ship a separate migration plus checksum-guarded replacements/backups. Do not ship the cumulative CRM migration for an isolated ERP hotfix.

## Topology
For the replacement server, the user accepted one administrative SSH login with switching to separate site users for deployments, instead of one shared runtime user for all sites.

**Why:** preserve convenient SSH updates without granting every site access to all other sites' files.

**How to apply:** build and run ERP/PM2 under its site owner; use the administrative account only for system administration. Do not recreate the site solely to share a system user.

Production should expose ERP through nginx/HTTPS, not the direct API port.
The user approved a loopback-only API listener on the external server.

**Why:** An external TCP check confirmed the API port accepted direct connections;
nginx's upstream was verified to use loopback. This is not an IP allowlist for users.

**How to apply:** Keep this setting explicit in the external PM2 deployment,
not a global default that would break Replit's preview routing. Do not claim the
production port is closed until the user deploys and an external check confirms it.

- Node 24 + repository-pinned pnpm 11 through Corepack. API under PM2 as `erp-davidov` on port 10000: `set -a; source .env; set +a; pm2 start artifacts/api-server/dist/index.mjs --name erp-davidov --node-args="--enable-source-maps"; pm2 save`. api-server serves ONLY /api; env is captured by PM2 at start (no dotenv).
- Frontend is a static build: `PORT=10000 BASE_PATH=/ corepack pnpm --filter @workspace/erp-platform run build` → `artifacts/erp-platform/dist/public`, served by nginx.
- DB: local Postgres, db `erp_davidov`, user `erp_davidov_usr` (in `.env`).

## Nginx (the recurring problem)
### Replacement deployment: separate application routing from panel configuration

The user chose the standard FastPanel site directory for ERP so the normal site-plus-database backup includes application files, rather than relying on a user-wide differential backup for an app outside the site root.

**Why:** the standard site backup omitted the application under apps; backup completeness and familiar panel operations outweigh retaining that source location. The user subsequently confirmed that standard backups work after moving into the site directory; preserve this compatibility.

**How to apply:** migrate deliberately with a private file backup, PM2 working-directory and upload-path checks. Keep only the compiled public frontend web-accessible through the internal listener; moving sources under the site's directory must not expose `.env`, Git, or backups. Verify the resulting panel backup, and back up external Nginx configuration separately.

Keep ERP routing in a separate loopback-only Nginx server, with FastPanel managing the external reverse proxy and HTTPS. The user approved this separation and confirmed successful frontend/API HTTP checks after saving the panel settings.

**Why:** FastPanel regenerates its site configuration; repeatedly restoring a manually edited generated file is not an acceptable maintenance strategy.

**How to apply:** the replacement uses the internal listener `127.0.0.1:10001` for static frontend/SPA routing and `/api/` forwarding to the loopback API. FastPanel proxies to that listener with its own static handling disabled. Preserve forwarded client/protocol headers through both hops and disable buffering with a long read timeout at both layers for SSE. Keep panel-side timeout settings in the site's additional include. Do not treat successful health checks as proof that HTTPS, forwarded headers, uploads, SSE, or reboot persistence have all been verified.

### Legacy server configuration (not the replacement's maintenance procedure)
- Config file: `/etc/nginx/fastpanel2-available/ordis_co_il_usr/erp.davidov-k.co.il.conf`.
- **FastPanel REGENERATES this file** on any site-settings change in the panel, reverting it to proxy-everything. Fix = restore from backup `~/erp-nginx-backup.conf` (`/var/www/ordis_co_il_usr/data/erp-nginx-backup.conf`), then `sudo nginx -t && sudo systemctl reload nginx`.
- Required edits vs the panel default:
  1. `set $root_path .../erp.davidov-k.co.il/artifacts/erp-platform/dist/public;`
  2. `location ^~ /api { proxy_pass http://erp.davidov-k.co.il; include /etc/nginx/proxy_params; }` — `^~` is critical or the static-extensions regex block intercepts `/api/storage/*.png`.
  3. `location / { try_files $uri /index.html; }` (SPA fallback).
  4. Extensions block → `try_files $uri =404;`, delete `@fallback`.

## Standard update procedure (given to the user)
```bash
cd ~/www/erp.davidov-k.co.il
git pull --ff-only origin main
corepack pnpm --config.registry=https://registry.npmjs.org/ install --frozen-lockfile
corepack pnpm --config.registry=https://registry.npmjs.org/ --filter @workspace/api-server run build
PORT=10000 BASE_PATH=/ corepack pnpm --config.registry=https://registry.npmjs.org/ --filter @workspace/erp-platform run build
pm2 restart erp-davidov --update-env
```
If `.env` changed, source it before restarting: `set -a; source .env; set +a;` then `pm2 restart erp-davidov --update-env`.

## Verify Git synchronization before building
- The production checkout can retain local modifications to tracked package/workspace files. Preserve them deliberately, but never treat a completed build as proof that Git synchronized: an old checkout can build successfully.
- Before building, run `git fetch origin`, fast-forward with `git pull --ff-only origin main`, and verify `git rev-parse HEAD` equals `git rev-parse origin/main`. Also verify any newly added critical source file exists.

**Why:** A formula fix existed on `origin/main` while the production checkout remained on an older `main`; the old source still compiled, so install/build/restart produced a healthy but stale application.

**How to apply:** Make commit equality a release gate. If tracked server-only package files complicate pulls, stash only those files, pull, then reapply them; keep uploads and `.env` outside Git.

## GitHub transport compatibility
- Keep this production checkout on Git protocol v0 and HTTP/1.1 (`protocol.version=0`, `http.version=HTTP/1.1` in local Git config).

**Why:** Git 2.39.5 with Debian's libcurl 7.88.1 could list the public GitHub repository but full HTTP/2 fetches failed with a misleading Username prompt and truncated ref-listing errors. Forcing both settings restored normal `git pull`.

**How to apply:** If public GitHub unexpectedly asks for credentials, do not enter them. Verify with a one-off fetch forcing HTTP/1.1 and protocol v0, then retain those local settings.

## Production DB schema changes
- Do not accumulate manual SQL handover files, root dumps, or stale full-schema sync scripts in the repository. Production is current; completed one-off SQL is removed after use.
- Keep `lib/db/drizzle/` intact as the canonical schema history for fresh installs and future migrations.
- Production migration 0004 was applied manually, so automatic `migrate` must not be run until its ledger state is reconciled; otherwise it may repeat already-applied DDL.

**Why:** mixing generated migrations, recovery scripts, dumps, and one-off handovers created clutter and made deployment instructions ambiguous.

**How to apply:** for each future schema change, generate the normal Drizzle migration. Before deploying it, verify production's migration ledger and schema; if a manual SQL handover is explicitly needed, agree on one temporary path and remove the file after production is verified.

## Build/install quirks on that server
**Rule:** Build frontend releases outside nginx's live document root; preserve web-readable directory permissions when promoting staged files.

**Why:** Interrupted Vite builds can leave the live output empty. A staging directory created by `mktemp -d` has mode 700; copying its root with `cp -a staging/. public/` transfers that mode and blocks nginx even when the build succeeded.

**How to apply:** Verify the staged index before promotion, ensure the public directory is traversable by nginx (755), and check HTTP afterward. Never recursively relax permissions on the project or private files.

- Do not rely on the server's global npmmirror registry: pnpm 11 checks explicit lockfile tarball hosts against the active registry and rejects a mismatch. Keep a project-owned npmjs registry compatible with the committed frozen lockfile; never rewrite or sed-patch the lockfile on production.
- Invoke pnpm through `corepack pnpm --config.registry=https://registry.npmjs.org/`: Corepack honors the exact repository-pinned version, and the CLI registry overrides even pnpm globalconfig. pnpm 11 ignores legacy `onlyBuiltDependencies`; approved scripts must be committed as `allowBuilds` (at least `esbuild`) before deployment. A production-only `pnpm approve-builds` dirties `pnpm-workspace.yaml`; restoring it before later pnpm commands makes the dependency status check rerun installation and fail again.
- Root `pnpm build` fails on mockup-sandbox — build api-server and erp-platform with `--filter` instead.
- Low RAM: a 2G swapfile was added (fstab) after OOM kills during install/build.

**Why:** A deployment required repeated manual recovery because the server used pnpm 11 with a global mirror while the repository still carried pnpm 10 build-approval settings and an npmjs tarball URL.

**How to apply:** pin pnpm, registry, and `allowBuilds` in the repository; validate the exact CLI-registry frozen-install command under a conflicting server config before production; keep the production checkout free of tracked local edits.

- Google Drive own-keys OAuth: redirect URI is derived from the request host (x-forwarded-host/Host), no REPLIT_DOMAINS needed on the external server. The Google OAuth app must be PUBLISHED (In production, no verification needed) — Testing mode revokes refresh tokens after 7 days, so Drive drops weekly.

## Schema drift after code-only deploy (Aug 2026)
- Symptom set: "values disappeared" / empty admin lists / "Аккаунт —" right after a git-pull deploy = missing `db push` on prod (Drizzle selects new columns → queries 500 → UI renders empty; data is intact). Check `pm2 logs erp-api` for `column ... does not exist`.
- Resolve drift from the canonical Drizzle schema/migration after checking the production ledger; do not recreate a persistent catch-all sync SQL.

## HTTP/2 and asset caching (Nov 2026)
- HTTP/2 is enabled via the FastPanel site HTTPS setting «Включить HTTP2»; verified `curl --http2` → 2.
- Long immutable cache for hashed `/assets/` lives in the internal listener config (`location ^~ /assets/`); index.html stays no-cache. Hotfix build.sh keeps old hashed assets, which this cache relies on.

**Why:** page opens were waiting on HTTP/1.1 connection limits (SSE holds one) and on revalidation of a 4.3 MB bundle.
