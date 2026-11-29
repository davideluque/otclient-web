#!/usr/bin/env bash
# Build the web client, the TV bundle and the proxy into a new release under
# $DEPLOY_ROOT/releases/<sha>, then switch $DEPLOY_ROOT/current to it.
# Never uses sudo: DEPLOY_ROOT must already be writable by you. See docs/hosting.md.
#
#   DEPLOY_ROOT=/var/www/game.example scripts/deploy-host.sh
#
# Optional: KEEP_RELEASES (default 5), PROXY_UNIT (default otclient-proxy,
# a systemd user unit restarted only when the proxy bundle changed),
# ALLOW_DIRTY=1 to deploy uncommitted changes.
set -euo pipefail

: "${DEPLOY_ROOT:?Set DEPLOY_ROOT to the site directory, e.g. /var/www/game.example}"
KEEP_RELEASES="${KEEP_RELEASES:-5}"
PROXY_UNIT="${PROXY_UNIT:-otclient-proxy}"
cd "$(dirname "$0")/.."

[[ -d "$DEPLOY_ROOT" && -w "$DEPLOY_ROOT" ]] || {
  echo "$DEPLOY_ROOT must exist and be writable by $(id -un). Create it once with sudo (docs/hosting.md)." >&2
  exit 1
}
if [[ -n "$(git status --porcelain)" && "${ALLOW_DIRTY:-}" != 1 ]]; then
  echo 'Working tree has uncommitted changes. Commit them or set ALLOW_DIRTY=1.' >&2
  exit 1
fi
[[ -f public/assets/760/Tibia.spr ]] || echo 'Warning: public/assets/760 has no Tibia.spr; players will need to load assets themselves.' >&2

sha="$(git rev-parse --short=12 HEAD)"
[[ -z "$(git status --porcelain)" ]] || sha="$sha-dirty-$(date +%s)"
release="$DEPLOY_ROOT/releases/$sha"

npm run build
npm run tv:build

stage="$DEPLOY_ROOT/releases/.stage-$$"
trap 'rm -rf "$stage"' EXIT
mkdir -p "$stage/proxy"
cp -a dist "$stage/web"
cp -a dist-tv "$stage/tv"
# One self-contained file, so the release does not depend on this checkout's node_modules.
npx --no-install esbuild proxy/server.ts --bundle --platform=node --target=node24 \
  --format=cjs --log-level=warning --outfile="$stage/proxy/server.cjs"
previous="$(readlink -f "$DEPLOY_ROOT/current" 2>/dev/null || true)"
[[ -z "$previous" || ! -f "$previous/proxy/server.cjs" ]] || cp "$previous/proxy/server.cjs" "$stage/previous-proxy.cjs"
rm -rf "$release"
mv "$stage" "$release"

ln -sfn "releases/$sha" "$DEPLOY_ROOT/current.next"
mv -Tf "$DEPLOY_ROOT/current.next" "$DEPLOY_ROOT/current"
echo "Live: $release"

if systemctl --user cat "$PROXY_UNIT" >/dev/null 2>&1; then
  if cmp -s "$release/previous-proxy.cjs" "$release/proxy/server.cjs"; then
    echo "Proxy unchanged; $PROXY_UNIT keeps running."
  else
    systemctl --user restart "$PROXY_UNIT"
    echo "Restarted $PROXY_UNIT (open game sessions were disconnected)."
  fi
else
  echo "No systemd user unit $PROXY_UNIT; install it from platforms/server/otclient-proxy.service.example." >&2
fi

rm -f "$release/previous-proxy.cjs"

# Keep the newest KEEP_RELEASES releases, never the live one.
live="$(basename "$(readlink -f "$DEPLOY_ROOT/current")")"
find "$DEPLOY_ROOT/releases" -mindepth 1 -maxdepth 1 -type d ! -name '.*' ! -name "$live" -printf '%T@ %f\n' \
  | sort -rn | tail -n +"$KEEP_RELEASES" | while read -r _ name; do rm -rf "${DEPLOY_ROOT:?}/releases/$name"; done
