#!/usr/bin/env bash
# Puts the browser client next to a game server on one Linux machine
# (docs/hosting.md). `npm run server:package` makes the package and its sum.
#
#   sudo bash otclient.sh install PACKAGE SHA256   the first time; says what is missing
#   sudo bash otclient.sh update PACKAGE SHA256    a new version
#   sudo bash otclient.sh go-back                  the version before
#   sudo bash otclient.sh remove [--everything]    --everything: graphics and settings too
#
# It touches only /srv/otclient, /etc/otclient, /etc/nginx/otclient, one nginx
# site, one service and the user otweb. Never the firewall, other sites or
# services, or the game server.
#
# Rehearsal without root: OTCLIENT_ROOT=<folder> puts every path below that
# folder and takes nginx, systemctl and curl from its bin/.
set -euo pipefail
umask 022

ROOT=${OTCLIENT_ROOT:-}
SITE=$ROOT/srv/otclient
ASSETS=$SITE/shared/assets/860
SETTINGS=$ROOT/etc/otclient/proxy.env
SECRETS=$ROOT/etc/nginx/otclient
NODE=$ROOT/opt/node-24/bin/node
NGINX_SITE=$ROOT/etc/nginx/conf.d/otclient.conf
UNIT=$ROOT/etc/systemd/system/otclient-proxy.service
# What a release brings and where it goes. activate() saves and restores these.
FILES=("$SECRETS/security-headers.conf" "$NGINX_SITE" "$UNIT")
SOURCES=(nginx-security-headers.conf.example nginx-site.conf.example otclient-proxy.service.example)

STAGE='' ADDED='' SAVED='' BEFORE='' TRIAL=''

say() { printf '%s\n' "$*"; }
die() { printf 'STOPPED: %s\n' "$*" >&2; exit 1; }
own() { [[ -n $ROOT ]] || chown "$@"; }

finish() {
  local status=$?
  set +e
  trap - EXIT
  [[ -z $TRIAL ]] || kill "$TRIAL" 2>/dev/null
  [[ -z $SAVED ]] || undo
  [[ $status == 0 ]] || rm -rf ${ADDED:+"$ADDED"} # a release that never went live
  rm -rf ${STAGE:+"$STAGE"} ${SAVED:+"$SAVED"}
  exit "$status"
}

usage() { sed -n '5,8s/^# *//p' "${BASH_SOURCE[0]}" >&2; exit 2; }

# --- the package ---------------------------------------------------------

# Copies the package first, so nobody can change it between the check and the use.
unpack() {
  local package sum=${2,,} version file
  package=$(realpath -e -- "$1" 2>/dev/null) || die "There is no file $1."
  [[ $sum =~ ^[0-9a-f]{64}$ ]] || die 'The second value must be the sha256 sum: 64 signs, 0-9 and a-f.'
  [[ $package != /home/* ]] || die 'This script reads nothing from /home. Copy the package to /var/tmp first.'
  STAGE=$(mktemp -d "$SITE/releases/.new.XXXXXX")
  cp -- "$package" "$STAGE/package"
  [[ $(sha256sum <"$STAGE/package") == "$sum  -" ]] || die 'The sha256 sum is wrong: the package is damaged or not the right one. Nothing was changed.'
  mkdir "$STAGE/release"
  tar -xzf "$STAGE/package" -C "$STAGE/release" --strip-components=1 --no-same-owner --no-same-permissions \
    || die 'The package cannot be unpacked. Nothing was changed.'
  [[ -z $(find "$STAGE/release" ! -type f ! -type d -print -quit) ]] || die 'The package contains links or special files. Nothing was changed.'
  for file in VERSION.txt web/play.html tv/play.html proxy/server.cjs server/otclient.sh server/check-asset-dir.ts "${SOURCES[@]/#/server/}"; do
    [[ -s $STAGE/release/$file ]] || die "The package has no $file. Nothing was changed."
  done
  version=$(<"$STAGE/release/VERSION.txt")
  [[ $version =~ ^[0-9A-Za-z][0-9A-Za-z.-]{0,39}$ ]] || die 'The package has no valid version. Nothing was changed.'
  # The sum in the name: the same name always means the same content.
  RELEASE=$version-${sum:0:12}
  say "The package is complete: version $version."
}

keep_release() {
  [[ ! -d $SITE/releases/$RELEASE ]] || return 0
  ADDED=$SITE/releases/$RELEASE
  mv -T "$STAGE/release" "$ADDED"
}

# --- what the owner must bring -------------------------------------------

# Read by Node, exactly as the proxy will read it.
setting() { env -i "$NODE" --env-file="$SETTINGS" -p 'process.env[process.argv[1]] ?? ""' "$1"; }

read_settings() {
  [[ -f $SETTINGS ]] || die "$SETTINGS is missing. Run install first."
  own root:otweb "$SETTINGS"
  chmod 640 "$SETTINGS"
  local origin
  origin=$(setting WS_ALLOWED_ORIGINS)
  PORT=$(setting WS_PORT)
  DOMAIN=''
  [[ ! $origin =~ ^https://([a-z0-9]+([.-][a-z0-9]+)*)$ || $origin == https://game.example ]] || DOMAIN=${BASH_REMATCH[1]}
  [[ $PORT =~ ^[1-9][0-9]{1,4}$ ]] || die "WS_PORT in $SETTINGS must be a port number, for example 8091."
}

# Prints one line for each missing thing. $1: the release that holds the graphics check.
missing() {
  local problems cert=$ROOT/etc/letsencrypt/live/$DOMAIN
  if [[ -z $DOMAIN ]]; then
    say "- Your domain. Write it in $SETTINGS, in the line WS_ALLOWED_ORIGINS=https://..."
  elif [[ ! -s $cert/fullchain.pem || ! -s $cert/privkey.pem ]]; then
    say "- The certificate for $DOMAIN: $cert/fullchain.pem and privkey.pem"
  fi
  if [[ ! -f $SECRETS/htpasswd ]]; then
    say "- The password for the site: $SECRETS/htpasswd"
  elif grep -qvE '^[^:]+:\$(5|6|2y|apr1)\$.+' "$SECRETS/htpasswd" || [[ ! -s $SECRETS/htpasswd ]]; then
    say "- A valid password: $SECRETS/htpasswd must have only lines like family:<hash>. Make it again."
  fi
  if [[ -n $(find "$ASSETS" -type l -print -quit) ]]; then
    say "- The graphics as real files. $ASSETS contains links: copy with cp -rL."
  elif ! problems=$("$NODE" "$1/server/check-asset-dir.ts" "$ASSETS" 860 2>&1); then
    say '- The private graphics:'
    sed 's/^/    /' <<<"$problems"
  fi
}

# Closes what is private to everybody but root and nginx.
close_private_files() {
  if [[ -z $(find "$ASSETS" -type l -print -quit) ]]; then
    own -R root:www-data "$ASSETS"
    chmod -R u=rwX,g=rX,o= "$ASSETS"
  fi
  if [[ -f $SECRETS/htpasswd ]]; then
    own root:www-data "$SECRETS/htpasswd"
    chmod 640 "$SECRETS/htpasswd"
  fi
  [[ -s $SECRETS/access.conf ]] || die "$SECRETS/access.conf is missing. Run install to make new keys."
  chmod 600 "$SECRETS/access.conf"
}

# --- checks ----------------------------------------------------------------

proxy_answers() {
  local i
  for ((i = 0; i < 40; i++)); do
    ! curl --noproxy '*' -fs -m 2 -o /dev/null "http://127.0.0.1:$1/healthz" || return 0
    sleep 0.25
  done
  return 1
}

# Also makes sure that it is our proxy: another program could have the port.
live_proxy_answers() {
  proxy_answers "$PORT" || return 1
  [[ -n $ROOT ]] || ss -Hltne "sport = :$PORT" | grep -qw "uid:$(id -u otweb)"
}

# Starts the release's proxy beside the running one, with the real settings.
try_proxy() {
  local port user=()
  [[ -n $ROOT ]] || user=(setpriv --reuid=otweb --regid=otweb --init-groups --no-new-privs)
  port=$("$NODE" -e 'const s = require("node:net").createServer().listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close(); })')
  (cd / && exec env -i NODE_ENV=production WS_HOST=127.0.0.1 WS_PORT="$port" "${user[@]}" \
    "$NODE" --env-file="$SETTINGS" "$1/proxy/server.cjs") >"$STAGE/trial.log" 2>&1 9>&- &
  TRIAL=$!
  proxy_answers "$port" || { cat "$STAGE/trial.log" >&2; die 'The new proxy does not start with your settings. Nothing was changed.'; }
  kill "$TRIAL"
  wait "$TRIAL" 2>/dev/null || true
  TRIAL=''
}

# nginx -t says nothing about a port that another program has, and a reload fails only in nginx's own log.
ports_free() {
  local port pid program unit
  [[ -z $ROOT ]] || return 0
  for port in 80 443; do
    pid=$(ss -Hltnp "sport = :$port" | sed -n '/"nginx"/d; s/.*users:(("[^"]*",pid=\([0-9]*\).*/\1/p' | sed -n 1p)
    [[ -n $pid ]] || continue
    program=$(readlink "/proc/$pid/exe") || program="process $pid"
    unit=$(ps -o unit= -p "$pid") || unit=
    die "Port $port belongs to another program: $program, service ${unit:--}. nginx needs that port. The site was not changed. If you know that program and do not need it, stop it (sudo systemctl disable --now SERVICE) and run this again. If you do not know it, leave it and ask first."
  done
}

# Is the site open without its password? Only a changed line in access.conf does that (docs/hosting.md).
site_is_open() { grep -qE '^[[:space:]]*default[[:space:]]+"?off"?;' "$SECRETS/access.conf"; }

# page PATH CODE [cookie]: does nginx on this machine answer with this code?
# The cookie goes through stdin, so it never shows in the list of processes.
page() {
  local i code cookie='' how='without the password'
  if [[ -n ${3:-} ]]; then
    how='with the password'
    cookie=$(sed -n 's/^ *"\([0-9a-f]\{32\}\)" off;$/cookie = "otclient_gate=\1"/p' "$SECRETS/access.conf")
  fi
  for ((i = 0; i < 20; i++)); do # nginx needs a moment after a reload
    code=$(curl --noproxy '*' -ks -m 5 -o /dev/null -w '%{http_code}' --resolve "$DOMAIN:443:127.0.0.1" -K - "https://$DOMAIN$1" <<<"$cookie") || true
    [[ $code != "$2" ]] || return 0
    sleep 0.25
  done
  die "https://$DOMAIN$1 $how answers $code, not $2. The reason may be in /var/log/nginx/error.log."
}

# --- switching -------------------------------------------------------------

switch() { # link target
  ln -sfn "$2" "$SITE/$1.new"
  mv -Tf "$SITE/$1.new" "$SITE/$1"
}

restart_proxy() {
  systemctl daemon-reload && systemctl enable --quiet otclient-proxy && systemctl restart otclient-proxy
}

# Everything back as it was before activate(). Runs from finish().
undo() {
  local i ok=1
  say 'Going back to how it was before.' >&2
  # Before its file goes: systemd cannot stop a service it no longer knows.
  [[ -n $BEFORE ]] || systemctl disable --now --quiet otclient-proxy 2>/dev/null
  for i in "${!FILES[@]}"; do
    if [[ -f $SAVED/$i ]]; then cp -p "$SAVED/$i" "${FILES[i]}" || ok=''; else rm -f "${FILES[i]}" || ok=''; fi
  done
  if [[ -n $BEFORE ]]; then
    PORT=$(sed -n 's/^Environment=WS_PORT=//p' "$UNIT")
    switch current "$BEFORE" && restart_proxy && live_proxy_answers || ok=''
  else
    rm -f "$SITE/current"
    systemctl daemon-reload
  fi
  nginx -t -q && systemctl reload nginx || ok=''
  if [[ -n $ok ]]; then say 'Done: everything is as before.' >&2
  else say 'Not everything could go back. Look at: nginx -t, and journalctl -u otclient-proxy' >&2; fi
}

activate() { # the name of a release
  local release=$SITE/releases/$1 i list how
  read_settings
  close_private_files
  list=$(missing "$release")
  if [[ -n $list ]]; then
    say "Still missing (docs/hosting.md says how):"$'\n'"$list" >&2
    die 'Add these and run the same line again. The site was not changed.'
  fi
  systemctl is-active --quiet nginx || die 'nginx is not running. Start it first.'
  nginx -t -q || die 'The settings of nginx have a fault already, not from this script. Repair that first.'
  ports_free
  try_proxy "$release"

  BEFORE=$(readlink "$SITE/current" || true)
  list=$(mktemp -d "$SITE/.saved.XXXXXX")
  for i in "${!FILES[@]}"; do [[ ! -f ${FILES[i]} ]] || cp -p "${FILES[i]}" "$list/$i"; done
  SAVED=$list # from here on, any stop puts everything back
  for i in "${!FILES[@]}"; do
    sed "s/game\.example/$DOMAIN/g; s/\(127\.0\.0\.1:\|WS_PORT=\)8091/\1$PORT/g" "$release/server/${SOURCES[i]}" >"${FILES[i]}.new"
    mv -f "${FILES[i]}.new" "${FILES[i]}"
  done
  nginx -t -q || die 'nginx does not accept the new site file.'
  switch current "releases/$1"
  say 'Restarting the proxy. Players lose the connection for a moment.'
  restart_proxy || die 'The service otclient-proxy does not start. See: journalctl -u otclient-proxy'
  live_proxy_answers || die "The proxy does not answer on port $PORT, or another program has this port. See: journalctl -u otclient-proxy"
  systemctl reload nginx
  if site_is_open; then
    page /play.html 200
    page /assets/860/manifest.json 200
    how='open to everybody, the password is switched off'
  else
    page /play.html 401
    page /assets/860/manifest.json 401
    page /game 401
    how='behind the password'
  fi
  page /play.html 200 cookie
  page / 200 cookie
  page /assets/860/manifest.json 200 cookie

  ADDED='' SAVED='' # live: from here on, a stop changes nothing back
  rm -rf "$list"
  [[ -z $BEFORE || $BEFORE == "releases/$1" ]] || switch previous "$BEFORE"
  say "Live: $1 on https://$DOMAIN/ ($how)."
}

# Only the live release and the one before it stay. The dot names are what a
# power cut during an earlier run left behind.
clean_up() {
  local name
  for name in "$SITE"/releases/{*,.new.*} "$SITE"/.saved.*; do
    [[ $name -ef $SITE/current || $name -ef $SITE/previous ]] || rm -rf "$name"
  done
}

# --- the four verbs ----------------------------------------------------------

install_client() {
  [[ -n $ROOT ]] || id otweb >/dev/null 2>&1 \
    || useradd --system --user-group --no-create-home --home-dir /nonexistent --comment otclient-web --shell /usr/sbin/nologin otweb
  mkdir -p "$SITE/releases" "$ASSETS" "${SETTINGS%/*}" "$SECRETS"
  own root:www-data "$SECRETS"
  chmod 750 "$SECRETS"
  unpack "$@"
  if [[ ! -e $SETTINGS ]]; then
    install -m 640 "$STAGE/release/server/proxy.env.example" "$SETTINGS"
    say "Made the settings file $SETTINGS."
  fi
  if [[ ! -e $SECRETS/access.conf ]]; then
    (umask 077 && bash "$STAGE/release/server/new-access-secrets.sh" >"$STAGE/access.conf")
    mv "$STAGE/access.conf" "$SECRETS/access.conf"
    say "Made the secret keys $SECRETS/access.conf (only root can read them)."
  fi
  keep_release
  activate "$RELEASE"
  clean_up
}

update_client() {
  [[ -L $SITE/current ]] || die 'The client is not installed yet. Use install.'
  unpack "$@"
  keep_release
  activate "$RELEASE"
  clean_up
}

go_back() {
  local target
  target=$(readlink "$SITE/previous") || die 'There is no version to go back to.'
  [[ -d $SITE/$target ]] || die 'The version before is no longer there.'
  STAGE=$(mktemp -d "$SITE/releases/.new.XXXXXX")
  activate "${target#releases/}"
  say 'Run go-back again to return to the newer version.'
}

remove_client() {
  [[ $# == 0 || $1 == --everything ]] || usage
  if [[ -f $NGINX_SITE ]]; then
    mv "$NGINX_SITE" "$NGINX_SITE.off" # nginx reads only *.conf
    if ! nginx -t -q; then
      mv "$NGINX_SITE.off" "$NGINX_SITE"
      die 'nginx has a fault without the site file, so the file is back. Nothing was removed.'
    fi
    ! systemctl is-active --quiet nginx || systemctl reload nginx
    rm "$NGINX_SITE.off"
  fi
  if [[ -f $UNIT ]]; then
    systemctl disable --now --quiet otclient-proxy
    rm "$UNIT"
    systemctl daemon-reload
  fi
  rm -rf "$SITE/current" "$SITE/previous" "$SITE/releases"
  say 'Removed the site, the service and the programs.'
  if [[ ${1:-} == --everything ]]; then
    rm -rf "$SITE" "${SETTINGS%/*}" "$SECRETS" "$ROOT/var/lib/otclient"
    # Only the user that install made, not one of the same name.
    [[ -n $ROOT || $(getent passwd otweb | cut -d: -f5) != otclient-web ]] || userdel otweb
    say 'Removed the graphics, the settings, the password and the user of the proxy too. The certificate stays (certbot delete).'
  else
    say "Still here: the graphics ($ASSETS), the settings ($SETTINGS)," \
      "the password and keys ($SECRETS), the user otweb, playtest results in /var/lib/otclient, and the certificate." \
      'To delete them too, except the certificate: remove --everything'
  fi
}

main() {
  local verb=${1:-} tool
  shift || true
  case $verb/$# in install/2 | update/2 | go-back/0 | remove/[01]) ;; *) usage ;; esac
  if [[ -n $ROOT ]]; then
    PATH=$ROOT/bin:$PATH
    for tool in nginx systemctl curl; do [[ -x $ROOT/bin/$tool ]] || die "A rehearsal needs its own $ROOT/bin/$tool."; done
    mkdir -p "$ROOT/run"
  else
    [[ $EUID == 0 ]] || die 'Run it with sudo.'
    for tool in nginx systemctl curl openssl tar setpriv flock ss; do
      command -v "$tool" >/dev/null || die "The program $tool is missing."
    done
  fi
  [[ $verb == remove || $("$NODE" -p 'process.versions.node.split(".")[0]' 2>/dev/null) == 24 ]] || die "Node 24 must be at $NODE."
  exec 9>"$ROOT/run/otclient-web.lock"
  flock -n 9 || die 'This script is already running.'
  trap finish EXIT
  trap 'exit 130' INT TERM HUP
  case $verb in
    install) install_client "$@" ;;
    update) update_client "$@" ;;
    go-back) go_back ;;
    remove) remove_client "$@" ;;
  esac
}

# On one line: an update replaces this file while bash still reads it.
main "$@"; exit
