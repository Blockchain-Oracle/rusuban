#!/usr/bin/env bash
# Builds the release, the site (landing + docs + install.sh) and the web app, and syncs them to the
# server folders that the Coolify apps rusuban-site and rusuban-app serve with nginx. A sync is live
# at once (no rebuild); the Coolify apps only need a redeploy when apps/site/deploy/*.nginx.conf
# changes. Needs: ssh access to agari-box.
set -euo pipefail
cd "$(dirname "$0")/.."
SITE="${RUSUBAN_SITE:-https://rusuban.84.46.247.92.sslip.io}"
APP="${RUSUBAN_APP:-https://app.rusuban.84.46.247.92.sslip.io}"
HOST="${RUSUBAN_WEB_HOST:-agari-box}"

RUSUBAN_SITE="$SITE" RUSUBAN_APP="$APP" pnpm release
(cd apps/site && rm -rf out && NEXT_PUBLIC_SITE_URL="$SITE" NEXT_PUBLIC_APP_URL="$APP" pnpm build)
(cd apps/app && rm -rf dist && pnpm export:web)

ssh "$HOST" 'mkdir -p /data/rusuban/site /data/rusuban/app'
rsync -az --delete apps/site/out/ "$HOST:/data/rusuban/site/"
rsync -az --delete apps/app/dist/ "$HOST:/data/rusuban/app/"
for u in "$SITE/" "$SITE/docs/" "$SITE/install.sh" "$SITE/releases/latest.json" "$APP/"; do
  printf '%s %s\n' "$(curl -s -o /dev/null -w '%{http_code}' "$u")" "$u"
done
