#!/usr/bin/env bash
set -euo pipefail
if [[ $# != 2 ]]; then echo "Usage: bash build.sh PROJECT BACKUP"; exit 2; fi
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(realpath "$1")"
BACKUP="$(realpath "$2")"
node "$HERE/install.mjs" verify "$ROOT"
node - "$HERE" "$BACKUP" <<'JS'
const fs = require("node:fs"), path = require("node:path");
const [here, backup] = process.argv.slice(2);
const a = JSON.parse(fs.readFileSync(path.join(here, "manifest.json")));
const b = JSON.parse(fs.readFileSync(path.join(backup, "manifest.json")));
if (JSON.stringify(a) !== JSON.stringify(b)) throw Error("Wrong backup");
for (const p of ["artifacts/api-server/dist/index.mjs", "artifacts/erp-platform/dist/public/index.html"]) {
  if (!fs.statSync(path.join(backup, p)).isFile()) throw Error("Missing backup build");
}
JS
cd "$ROOT"
STAGE="$(mktemp -d "$HOME/erp-web-build.XXXXXX")"
api_changed=0
cleanup() {
  local result=$?
  if (( result != 0 && api_changed == 1 )); then
    echo "Сборка не завершена. Восстанавливаем прежнюю сборку API."
    rm -rf -- "$ROOT/artifacts/api-server/dist"
    cp -a "$BACKUP/artifacts/api-server/dist" "$ROOT/artifacts/api-server/dist"
  fi
  rm -rf -- "$STAGE"
  exit "$result"
}
trap cleanup EXIT
# No install, migration, secrets, live request or process restart.
# Build the frontend away from nginx's live document root.
PORT=10000 BASE_PATH=/ corepack pnpm --filter @workspace/erp-platform run build --outDir "$STAGE/public"
test -s "$STAGE/public/index.html"
api_changed=1
corepack pnpm --filter @workspace/api-server run build
test -s "$ROOT/artifacts/api-server/dist/index.mjs"
# Keep old hashed assets for already-open browser tabs. Replace index last.
LIVE="$ROOT/artifacts/erp-platform/dist/public"
mkdir -p "$LIVE"
chmod 755 "$LIVE" "$STAGE/public"
for entry in "$STAGE/public"/* "$STAGE/public"/.[!.]*; do
  [[ -e "$entry" ]] || continue
  [[ "$(basename "$entry")" == "index.html" ]] && continue
  cp -a "$entry" "$LIVE/"
done
install -m 644 "$STAGE/public/index.html" "$LIVE/index.html.next"
mv -f "$LIVE/index.html.next" "$LIVE/index.html"
api_changed=0
echo "Сборки готовы. Перезапуск PM2 НЕ выполнен. Продолжите по README."
