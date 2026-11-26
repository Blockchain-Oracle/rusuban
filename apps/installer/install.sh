#!/bin/sh
# Rusuban: set up your own personal agent on a Fly.io Sprite.
#
#   curl -fsSL __RUSUBAN_SITE__/install.sh | sh
#
# It downloads the current release from this site, checks its SHA-256, then runs the setup,
# which asks for everything it needs (keys are typed into hidden prompts and stored in Sprites
# connectors, never on disk). Safe to re-run. Remove everything with:
#
#   curl -fsSL __RUSUBAN_SITE__/install.sh | sh -s -- --uninstall
set -eu

SITE="${RUSUBAN_SITE:-__RUSUBAN_SITE__}"
# The checksum and the release come from the same host, so the connection must be HTTPS. Plain
# HTTP is only for testing a release served from this computer (RUSUBAN_ALLOW_HTTP=1).
case "$SITE" in
  https://*) proto="=https" ;;
  http://127.0.0.1:*|http://localhost:*)
    if [ "${RUSUBAN_ALLOW_HTTP:-}" != "1" ]; then echo "Refusing plain HTTP." >&2; exit 1; fi
    proto="=http" ;;
  *) echo "Refusing $SITE: Rusuban installs only over HTTPS." >&2; exit 1 ;;
esac

need() {
  command -v "$1" >/dev/null 2>&1 || { echo "Rusuban needs $1. $2" >&2; exit 1; }
}
need node "Install Node.js 22 or newer from https://nodejs.org and run this again."
need curl ""
need tar ""
major=$(node -p 'process.versions.node.split(".")[0]')
if [ "$major" -lt 22 ]; then
  echo "Rusuban needs Node.js 22 or newer (this Mac has $(node -v))." >&2
  exit 1
fi

dir="$HOME/.rusuban/release"
mkdir -p "$dir"
meta=$(curl --proto "$proto" --tlsv1.2 -fsSL "$SITE/releases/latest.json")
field() { printf '%s' "$meta" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>process.stdout.write(String(JSON.parse(s)['$1']??'')))"; }
file=$(field file)
sum=$(field sha256)
case "$file" in
  rusuban-v[0-9]*.tgz) ;;
  *) echo "Unexpected release name: $file" >&2; exit 1 ;;
esac

echo "Downloading ${file}..."
curl --proto "$proto" --tlsv1.2 -fsSL "$SITE/releases/$file" -o "$dir/$file"
if command -v shasum >/dev/null 2>&1; then
  got=$(shasum -a 256 "$dir/$file" | cut -d' ' -f1)
else
  got=$(sha256sum "$dir/$file" | cut -d' ' -f1)
fi
if [ "$got" != "$sum" ]; then
  echo "The download does not match its checksum, so it will not run." >&2
  exit 1
fi

rm -rf "$dir/current"
mkdir -p "$dir/current"
tar -xzf "$dir/$file" -C "$dir/current"

# The setup asks questions, so it reads from the terminal, not from this piped script.
exec node "$dir/current/install.mjs" --release="$dir/current" "$@" </dev/tty
