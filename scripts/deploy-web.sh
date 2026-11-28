#!/usr/bin/env bash
# Builds the release, the site (landing + docs + install.sh) and the web app, and syncs them to the
# server folders that the Coolify apps rusuban-site and rusuban-app serve with nginx. A sync is live
# at once (no rebuild); the Coolify apps only need a redeploy when apps/site/deploy/*.nginx.conf
# changes. Needs: ssh access to agari-box.
set -euo pipefail
cd "$(dirname "$0")/.."
SITE="${RUSUBAN_SITE:-https://rusuban.xyz}"
APP="${RUSUBAN_APP:-https://app.rusuban.xyz}"
HOST="${RUSUBAN_WEB_HOST:-agari-box}"
ROOT=/data/rusuban

RUSUBAN_SITE="$SITE" RUSUBAN_APP="$APP" pnpm release
(cd apps/site && rm -rf out && NEXT_PUBLIC_SITE_URL="$SITE" NEXT_PUBLIC_APP_URL="$APP" pnpm build)
(cd apps/app && rm -rf dist-web && pnpm export:web)
# The Mac app's disk image (built with `pnpm --filter @rusuban/desktop build`) ships with the site.
DMG=$(ls -t apps/desktop/src-tauri/target/aarch64-apple-darwin/release/bundle/dmg/*.dmg 2>/dev/null | head -1 || true)
if [ -n "$DMG" ]; then mkdir -p apps/site/out/releases && cp "$DMG" apps/site/out/releases/Rusuban-mac-arm64.dmg; fi

# Screenshot tools write captures as owner-only (600); rsync keeps the mode, and nginx then answers
# 403. Everything served is readable by all.
chmod -R a+rX apps/site/out apps/app/dist-web
ssh "$HOST" "mkdir -p $ROOT/site $ROOT/app"
# No --delete: a tab opened before this deploy still finds the hashed chunks it was built with, and
# an installer mid-download still finds the tarball it read from latest.json. The pointers go last,
# so latest.json never names a tarball that isn't there yet.
rsync -az --exclude /install.sh --exclude /releases/latest.json apps/site/out/ "$HOST:$ROOT/site/"
rsync -az apps/site/out/releases/latest.json "$HOST:$ROOT/site/releases/latest.json"
rsync -az apps/site/out/install.sh "$HOST:$ROOT/site/install.sh"
rsync -az apps/app/dist-web/ "$HOST:$ROOT/app/"
# Hashed bundles and tarballs no build has produced for two weeks are gone for good.
ssh "$HOST" "find $ROOT/app/_expo $ROOT/site/_next -type f -mtime +14 -delete 2>/dev/null; \
  find $ROOT/site/releases -name 'rusuban-v*.tgz' -mtime +14 -delete 2>/dev/null; true"

fail=0
check() {
  local url=$1 want=$2 code
  code=$(curl -sS -o /tmp/rusuban-check.$$ -w '%{http_code}' --max-time 20 "$url") || code=000
  if [ "$code" = 200 ] && grep -q -- "$want" /tmp/rusuban-check.$$; then
    echo "ok   $code $url"
  else
    echo "FAIL $code $url (expected 200 containing \"$want\")"
    fail=1
  fi
  rm -f /tmp/rusuban-check.$$
}
check "$SITE/" "Rusuban"
check "$SITE/docs/" "Overview"
check "$SITE/install.sh" "SITE="
check "$SITE/releases/latest.json" "sha256"
check "$APP/" "<div id=\"root\">"
exit $fail
