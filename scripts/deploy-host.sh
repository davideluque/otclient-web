#!/usr/bin/env bash
# Build the web client, the TV bundle and the proxy into a new release under
# $DEPLOY_ROOT/releases/<sha>, then switch $DEPLOY_ROOT/current to it.
# The Tibia files go to $DEPLOY_ROOT/shared/assets/<set>, one copy for all
# releases. They are private: no build or release ever contains them.
# Never uses sudo: DEPLOY_ROOT must already be writable by you. See docs/hosting.md.
#
#   DEPLOY_ROOT=/var/www/game.example ASSETS_860_DIR=/path/to/converted-assets scripts/deploy-host.sh
#
# ASSETS_860_DIR is the converted 8.60 asset directory: manifest.json plus files
# with a content hash in their name. Keep it outside every git checkout. Leave
# it out to keep the set that is already published.
#
# Optional: KEEP_RELEASES (default 5), PROXY_UNIT (default otclient-proxy,
# a systemd user unit restarted only when the proxy bundle changed),
# ALLOW_DIRTY=1 to deploy uncommitted changes, ASSETS_ONLY=1 to update only the
# Tibia files, VITE_CLIENT_VERSION (default 860, the live server's protocol; 760
# and 761 publish public/assets/760, or ASSETS_760_DIR).
set -euo pipefail

: "${DEPLOY_ROOT:?Set DEPLOY_ROOT to the site directory, e.g. /var/www/game.example}"
KEEP_RELEASES="${KEEP_RELEASES:-5}"
PROXY_UNIT="${PROXY_UNIT:-otclient-proxy}"
export VITE_CLIENT_VERSION="${VITE_CLIENT_VERSION:-860}"
cd "$(dirname "$0")/.."

[[ -d "$DEPLOY_ROOT" && -w "$DEPLOY_ROOT" ]] || {
  echo "$DEPLOY_ROOT must exist and be writable by $(id -un). Create it once with sudo (docs/hosting.md)." >&2
  exit 1
}
if [[ -n "$(git status --porcelain)" && "${ALLOW_DIRTY:-}" != 1 ]]; then
  echo 'Working tree has uncommitted changes. Commit them or set ALLOW_DIRTY=1.' >&2
  exit 1
fi

# Check the Tibia files before the slow build.
case "$VITE_CLIENT_VERSION" in
  860 | 860-canary) asset_set=860; asset_source="${ASSETS_860_DIR:-}" ;;
  760 | 761) asset_set=760; asset_source="${ASSETS_760_DIR:-public/assets/760}"
    # A checkout without 7.6 files keeps the published set. A folder you name must be complete.
    [[ -n "${ASSETS_760_DIR:-}" || -f "$asset_source/Tibia.spr" ]] || asset_source='' ;;
  *) echo "Unknown VITE_CLIENT_VERSION $VITE_CLIENT_VERSION." >&2; exit 1 ;;
esac
assets="$DEPLOY_ROOT/shared/assets/$asset_set"
if [[ -n "$asset_source" ]]; then
  [[ -d "$asset_source" ]] || { echo "Asset directory $asset_source does not exist." >&2; exit 1; }
  node scripts/check-asset-dir.ts "$asset_source" "$asset_set" || exit 1
  if [[ "$asset_set" == 860 ]] && git -C "$asset_source" rev-parse --git-dir >/dev/null 2>&1; then
    echo "$asset_source is inside a git checkout. Move the private Tibia files out of it." >&2
    exit 1
  fi
elif [[ ! -f "$assets/manifest.json" ]]; then
  echo "No Tibia files for $asset_set are published yet. Set ASSETS_${asset_set}_DIR to their directory (docs/hosting.md)." >&2
  exit 1
fi

mkdir -p "$DEPLOY_ROOT/releases" "$DEPLOY_ROOT/shared/assets"
stage="$DEPLOY_ROOT/releases/.stage-$$"
trap 'rm -rf "$stage"' EXIT

# New files first and manifest.json last, by rename, so the live manifest never
# names a file that is not there yet. Players who loaded the previous manifest
# still fetch its files while they play, so those go at the next deploy.
publish_assets() {
  if [[ -z "$asset_source" ]]; then
    echo "Assets $asset_set: no source given, the published set stays."
    return
  fi
  local lists="$DEPLOY_ROOT/shared/.assets-$asset_set" file
  mkdir -p "$assets"
  rsync -rLt --chmod=Du=rwx,Dgo=rx,Fu=rw,Fgo=r --exclude=/manifest.json "$asset_source/" "$assets/"
  install -m 644 "$asset_source/manifest.json" "$assets/.manifest.next"
  mv -f "$assets/.manifest.next" "$assets/manifest.json"

  (cd "$asset_source" && find -L . -type f | LC_ALL=C sort) >"$lists.new"
  touch "$lists.live"
  (cd "$assets" && find . -type f | LC_ALL=C sort) \
    | LC_ALL=C comm -23 - <(LC_ALL=C sort -u "$lists.new" "$lists.live") \
    | while IFS= read -r file; do rm -f "$assets/$file"; done
  mv -f "$lists.new" "$lists.live"
  echo "Assets $asset_set: published $(wc -l <"$lists.live") files."
}

if [[ "${ASSETS_ONLY:-}" == 1 ]]; then
  publish_assets
  exit 0
fi

sha="$(git rev-parse --short=12 HEAD)"
[[ -z "$(git status --porcelain)" ]] || sha="$sha-dirty"
# Never rebuild a release in place: it may be the live one.
[[ ! -e "$DEPLOY_ROOT/releases/$sha" ]] || sha="$sha-$(date +%s)"
release="$DEPLOY_ROOT/releases/$sha"

# Build from a copy of public/ without any Tibia files.
mkdir -p "$stage/public" "$stage/proxy"
tar -C public -cf - --exclude='./assets/[0-9]*' --exclude='*.dat' --exclude='*.spr' --exclude='*.otb' --exclude='*.otbm' . \
  | tar -C "$stage/public" -xf -
export OTCLIENT_PUBLIC_DIR="$stage/public"
npm run build
npm run tv:build
rm -rf "$stage/public"

cp -a dist "$stage/web"
cp -a dist-tv "$stage/tv"
if [[ -n "$(find "$stage" \( -iregex '.*\.\(dat\|spr\|otb\|otbm\)' -o -path '*/assets/[0-9]*' -type d \) -print -quit)" ]]; then
  echo 'The build contains Tibia files; not deploying.' >&2
  exit 1
fi
# One self-contained file, so the release does not depend on this checkout's node_modules.
PROXY_OUT="$stage/proxy/server.cjs" npm run --silent build:proxy
previous="$(readlink -f "$DEPLOY_ROOT/current" 2>/dev/null || true)"
[[ -z "$previous" || ! -f "$previous/proxy/server.cjs" ]] || cp "$previous/proxy/server.cjs" "$stage/previous-proxy.cjs"
mv "$stage" "$release"

publish_assets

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
