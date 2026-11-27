#!/usr/bin/env bash
# Deploys Rusuban Cloud to the rusuban-cloud Sprite: the hub (one bundled file) and the agent
# bundle every workspace runs, then tells the owner's agent where the hub is. The secret the two
# share is made once on the Cloud Sprite and copied from Sprite to Sprite: it is never printed and
# never kept on this Mac. Connectors reach the Cloud Sprite by its label (rusuban-shared); no key
# is entered here. Needs: the sprite CLI, signed in.
set -euo pipefail
cd "$(dirname "$0")/.."
CLOUD=rusuban-cloud
AGENT=rusuban-agent
ROOT=/home/sprite/cloud
AGENT_ROOT=/home/sprite/rusuban
VERSION="v$(date -u +%Y%m%d%H%M)"

say() { printf '  %s\n' "$*"; }
run() { sprite exec -s "$1" -- "${@:2}" 2>/dev/null; }

pnpm --filter @rusuban/agent build >/dev/null
pnpm --filter @rusuban/cloud build >/dev/null
say "✓ built the hub and the agent bundle"

CLOUD_URL=$(sprite url -s "$CLOUD" | grep -o 'https://[^ ]*\.sprites\.app' | head -1)
AGENT_URL=$(sprite url -s "$AGENT" | grep -o 'https://[^ ]*\.sprites\.app' | head -1)
WEB_ORIGINS=$(run "$AGENT" sh -c "grep -s '^WEB_ORIGINS=' $AGENT_ROOT/agent.env | cut -d= -f2-")
[ -n "$CLOUD_URL" ] && [ -n "$AGENT_URL" ] || { echo "Sprite URLs not found"; exit 1; }

# The shared secret: kept if the hub already has one, made on the Cloud Sprite otherwise. It goes
# from Sprite to Sprite through a pipe: never written on this Mac, never printed.
run "$CLOUD" mkdir -p "$ROOT/agent" "$ROOT/hub" "$ROOT/data"
run "$CLOUD" sh -c "test -s $ROOT/owner.secret || (umask 077; node -e \"process.stdout.write(require('crypto').randomBytes(32).toString('base64url'))\" > $ROOT/owner.secret)"
run "$CLOUD" sh -c "umask 077; { printf 'PORT=8080\nNODE_ENV=production\nPUBLIC_URL=%s\nDATA_ROOT=%s\nAGENT_DIR=%s\nWEB_ORIGINS=%s\nOWNER_AGENT_URL=%s\nRUSUBAN_VERSION=%s\nOWNER_SECRET=' '$CLOUD_URL' '$ROOT/data' '$ROOT/agent' '$WEB_ORIGINS' '$AGENT_URL' '$VERSION'; cat $ROOT/owner.secret; printf '\n'; } > $ROOT/hub.env"
sprite exec -s "$CLOUD" -- cat "$ROOT/owner.secret" 2>/dev/null |
  sprite exec --stdin -s "$AGENT" -- sh -c "umask 077; { printf 'HUB_URL=%s\nHUB_SECRET=' '$CLOUD_URL'; cat; printf '\n'; } > $AGENT_ROOT/hub.env" 2>/dev/null
run "$CLOUD" sh -c "grep -q '^OWNER_SECRET=.\{32,\}' $ROOT/hub.env" || { echo "hub.env not written"; exit 1; }
run "$AGENT" sh -c "grep -q '^HUB_SECRET=.\{32,\}' $AGENT_ROOT/hub.env" || { echo "agent hub.env not written"; exit 1; }
say "✓ settings written on both Sprites (the secret never left them except through a pipe)"
# The owner's agent reads hub.env at start: restart it so it passes its tick on and accepts the hub.
run "$AGENT" sprite-env services restart agent >/dev/null || true

D=apps/agent/dist
sprite file push -p "$D/server.mjs" "$D/server.mjs.map" "$D/package.json" "$D/package-lock.json" "$CLOUD:$ROOT/agent/" >/dev/null
sprite file push -r -s "$CLOUD" "$D/drizzle" "$ROOT/agent/drizzle" >/dev/null
sprite exec -s "$CLOUD" --dir "$ROOT/agent" -- npm ci --omit=dev --no-audit --no-fund >/dev/null 2>&1
sprite file push -p apps/cloud/dist/hub.mjs apps/cloud/dist/hub.mjs.map "$CLOUD:$ROOT/hub/" >/dev/null
say "✓ hub and agent bundle on $CLOUD (dependencies installed)"

run "$CLOUD" sprite-env services delete hub >/dev/null || true
run "$CLOUD" node "--env-file=$ROOT/hub.env" "$ROOT/hub/hub.mjs" drop-warm >/dev/null || true
run "$CLOUD" sprite-env services create hub --cmd node \
  --args "--env-file=$ROOT/hub.env,$ROOT/hub/hub.mjs" --dir "$ROOT/hub" --http-port 8080 --no-stream >/dev/null
say "✓ hub service registered on port 8080"

ready=""
for _ in 1 2 3 4 5 6; do
  if curl -fsS --max-time 20 "$CLOUD_URL/health" >/dev/null 2>&1; then ready=1; break; fi
  sleep 3
done
[ -n "$ready" ] || { echo "hub did not answer on $CLOUD_URL/health"; exit 1; }

# The owner signs in with their Gmail address too: it routes to their own agent. Registered
# through the running hub (it holds the directory in memory).
EMAIL=$(run "$AGENT" node "--env-file=$AGENT_ROOT/agent.env" "--env-file-if-exists=$AGENT_ROOT/secrets.env" "$AGENT_ROOT/agent/server.mjs" owner-email | grep '@' | tail -1 || true)
if [ -n "$EMAIL" ]; then
  out=$(run "$CLOUD" sh -c "curl -s -X POST localhost:8080/admin/register -H 'content-type: application/json' -H \"x-hub-secret: \$(cat $ROOT/owner.secret)\" -d '{\"email\":\"$EMAIL\",\"url\":\"$AGENT_URL\"}'")
  case "$out" in *registered*) say "✓ your Gmail address signs in to your own agent" ;; *) say "! sign-in registration failed" ;; esac
fi
unset EMAIL
say "✓ $CLOUD_URL/health → $(curl -s --max-time 20 "$CLOUD_URL/health")"
