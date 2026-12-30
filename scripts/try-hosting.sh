#!/usr/bin/env bash
# Tries docs/hosting.md for real: installs the package on this machine with its
# own nginx and systemd, checks that everything private is closed, updates, goes
# back and removes it. It changes the machine, so it runs only on a clean one
# that is thrown away afterwards (.github/workflows/hosting.yml).
#   scripts/try-hosting.sh PACKAGE.tar.gz
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted ]] || { echo 'Only for a clean machine of GitHub.' >&2; exit 1; }
WORK=$(mktemp -d -p /var/tmp)
cp "$1" "$WORK/package.tar.gz"
PACKAGE=$WORK/package.tar.gz SUM=$(sha256sum <"$1" | cut -d' ' -f1) SITE=play.test PASSWORD=only-for-this-test
step() { printf '\n== %s\n' "$*"; }
fail() { printf 'FAILED: %s\n' "$*" >&2; exit 1; }
is() { [[ $2 == "$3" ]] || fail "$1: $2, expected $3"; printf 'ok  %s: %s\n' "$1" "$2"; }
site() { curl --noproxy '*' -ks -m 10 --resolve "$SITE:443:127.0.0.1" "$@"; }
code() { site -o /dev/null -w '%{http_code}' "$@"; }

step 'What the owner brings: certificate, password, graphics'
sudo mkdir -p "/etc/letsencrypt/live/$SITE" /srv/otclient/shared/assets/860
sudo openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=$SITE" -out "/etc/letsencrypt/live/$SITE/fullchain.pem" \
  -keyout "/etc/letsencrypt/live/$SITE/privkey.pem" 2>/dev/null
sudo install -d -g www-data -m 750 /etc/nginx/otclient
echo "family:$(openssl passwd -6 "$PASSWORD")" | sudo install -g www-data -m 640 /dev/stdin /etc/nginx/otclient/htpasswd
echo '{"format":"otc-web-1","things":"things-00000001.json","items":"items-00000001.json","sheets":{"files":["sheet-00000001.png"]}}' >"$WORK/manifest.json"
for name in things-00000001.json items-00000001.json sheet-00000001.png; do echo private >"$WORK/$name"; done
sudo cp "$WORK"/*.json "$WORK"/*.png /srv/otclient/shared/assets/860/

step 'Install'
tar -xzf "$PACKAGE" -C "$WORK" otclient-web/server/otclient.sh
INSTALLER=$WORK/otclient-web/server/otclient.sh
! sudo bash "$INSTALLER" install "$PACKAGE" "$SUM" || fail 'it must ask for the domain first'
sudo sed -i "s|https://game.example|https://$SITE|" /etc/otclient/proxy.env
# Port 443 taken by another program, as on some of GitHub's machines from the start.
taken() { ss -Hltn 'sport = :443' | grep -q .; }
refuses() {
  local said
  ! said=$(sudo bash "$INSTALLER" install "$PACKAGE" "$SUM" 2>&1) || fail 'it installs although another program has port 443'
  grep -q "Port 443 belongs to another program: $1" <<<"$said" || fail "it does not say who has port 443: $said"
  [[ ! -e /srv/otclient/current && ! -e /etc/nginx/conf.d/otclient.conf ]] || fail 'it changed the site before it looked'
  echo 'ok  port 443 taken: it says so and changes nothing'
}
if taken; then
  refuses /
  echo '::warning::Another program of this GitHub machine has port 443. The rest was not tried: run it again.'
  exit 0
fi
sudo systemd-run --quiet --unit=has-443 "$(command -v node)" -e 'require("net").createServer().listen(443, "127.0.0.2")'
until taken; do sleep 0.1; done
refuses '/.*/node, service has-443.service'
sudo systemctl stop has-443
while taken; do sleep 0.1; done
sudo bash "$INSTALLER" install "$PACKAGE" "$SUM"

step 'Without the password nothing opens'
for path in / /play.html /version.txt /assets/860/manifest.json /assets/860/sheet-00000001.png /login /game /ping /signup; do
  is "$path" "$(code "https://$SITE$path")" 401
done
is '/playtest, which only takes results' "$(code "https://$SITE/playtest")" 403
is '/icon-180.png' "$(code "https://$SITE/icon-180.png")" 200
is '/enter/ with a wrong key' "$(code "https://$SITE/enter/$(printf '0%.0s' {1..32})")" 404
is 'the page over http' "$(curl --noproxy '*' -s -o /dev/null -w '%{http_code}' -H "Host: $SITE" http://127.0.0.1/)" 301
is 'the proxy from outside' "$(ss -Hltn 'sport = :8091' | awk '{print $4}')" 127.0.0.1:8091

step 'With the password'
in=(-u "family:$PASSWORD")
site "${in[@]}" -c "$WORK/cookies" "https://$SITE/" -o "$WORK/page"
grep -q '<title>Ardora</title>' "$WORK/page" || fail 'the short address does not open the game'
grep -q 'jamera-root' "$WORK/page" || fail 'the short address opens another page'
is 'the cookie alone' "$(code -b "$WORK/cookies" "https://$SITE/assets/860/manifest.json")" 200
is 'the web build stamp' "$(site -b "$WORK/cookies" -D "$WORK/headers" "https://$SITE/version.txt")" "$(cat /srv/otclient/current/VERSION.txt)"
grep -qi '^Cache-Control: no-cache' "$WORK/headers" || fail 'the build stamp can go stale'
# Opens a WebSocket as the page does, asks, and prints the answer.
cat >"$WORK/ping.mjs" <<'JS'
import { createRequire } from 'node:module';
const { WebSocket } = createRequire(process.cwd() + '/package.json')('ws');
const [site, cookie] = process.argv.slice(2);
const ws = new WebSocket('wss://127.0.0.1/ping', { servername: site, rejectUnauthorized: false, headers: { Host: site, Cookie: cookie }, origin: 'https://' + site });
const done = text => { console.log(text); process.exit(); };
ws.on('open', () => ws.send('{"ping":7}'));
ws.on('message', data => done(JSON.parse(String(data)).pong));
ws.on('close', code => done('closed ' + code));
ws.on('error', error => done(error.message));
setTimeout(() => done('no answer'), 5000);
JS
cookie=$(awk '$6 == "otclient_gate" {print $6 "=" $7}' "$WORK/cookies")
is 'an answer from the proxy over a WebSocket' "$(node "$WORK/ping.mjs" "$SITE" "$cookie")" 7
is 'a WebSocket without the password' "$(node "$WORK/ping.mjs" "$SITE" none=1)" 'Unexpected server response: 401'
for path in / /assets/860/manifest.json /assets/860/sheet-00000001.png; do
  site "${in[@]}" -D "$WORK/headers" -o /dev/null "https://$SITE$path"
  grep -qi '^cloudflare-cdn-cache-control: no-store' "$WORK/headers" || fail "$path could get into Cloudflare's cache"
  if [[ $path == /assets/* ]]; then grep -qi '^cache-control: private' "$WORK/headers" || fail "$path is not marked private"; fi
done
echo 'ok  private files stay out of shared caches'

step 'New accounts, and the real address behind Cloudflare'
# Stands in for the account service: it answers with what it was told.
cat >"$WORK/signup.mjs" <<'JS'
import { createServer } from 'node:http';
createServer((req, res) => res.end([req.headers['x-real-ip'], req.headers.host, req.headers.authorization ?? 'none'].join(' '))).listen(7190, '127.0.0.1');
JS
node "$WORK/signup.mjs" &
trap 'kill %1' EXIT
is '/signup before it is switched on' "$(code "${in[@]}" "https://$SITE/signup")" 404
sudo install -m 644 /srv/otclient/current/server/nginx-signup.conf.example /etc/nginx/otclient/local-signup.conf
sudo install -m 644 /srv/otclient/current/server/nginx-cloudflare.conf.example /etc/nginx/otclient/local-cloudflare.conf
sudo nginx -t -q
sudo systemctl reload nginx
sleep 1
is '/signup without the password' "$(code "https://$SITE/signup")" 401
player=203.0.113.9 cloudflare=173.245.48.5
is 'a direct visitor who claims another address' "$(site "${in[@]}" -H "CF-Connecting-IP: $player" "https://$SITE/signup")" "127.0.0.1 $SITE none"
sudo ip address add "$cloudflare/32" dev lo
through() { code --interface "$cloudflare" -H "CF-Connecting-IP: $1" "${@:2}"; }
is 'a player who comes through Cloudflare' "$(site --interface "$cloudflare" "${in[@]}" -H "CF-Connecting-IP: $player" "https://$SITE/signup")" "$player $SITE none"
for _ in {1..14}; do guess=$(through "$player" -u family:wrong "https://$SITE/"); done
is 'somebody who guesses the password again and again' "$guess" 429
is 'the next player meanwhile, through the same Cloudflare' "$(through 203.0.113.10 "${in[@]}" "https://$SITE/")" 200

step 'Update, go back, remove'
FIRST=$(cat /srv/otclient/current/VERSION.txt)
tar -xzf "$PACKAGE" -C "$WORK" && echo next-version >"$WORK/otclient-web/VERSION.txt"
echo '# next' >>"$WORK/otclient-web/server/nginx-site.conf.example"
echo '# next' >>"$WORK/otclient-web/server/otclient-proxy.service.example"
next() { sudo cat /etc/nginx/conf.d/otclient.conf /etc/systemd/system/otclient-proxy.service | grep -c '^# next' || true; }
tar -czf "$WORK/next.tar.gz" -C "$WORK" otclient-web
sudo /srv/otclient/current/server/otclient.sh update "$WORK/next.tar.gz" "$(sha256sum <"$WORK/next.tar.gz" | cut -d' ' -f1)"
is 'the version after the update' "$(cat /srv/otclient/current/VERSION.txt)" next-version
is 'its own files for nginx and systemd' "$(next)" 2
is '/signup after the update' "$(code "${in[@]}" "https://$SITE/signup")" 200
sudo /srv/otclient/current/server/otclient.sh go-back
is 'the version after going back' "$(cat /srv/otclient/current/VERSION.txt)" "$FIRST"
is 'files of the next version after going back' "$(next)" 0
is '/signup after going back' "$(code "${in[@]}" "https://$SITE/signup")" 200
is 'the proxy after going back' "$(node "$WORK/ping.mjs" "$SITE" "$cookie")" 7
sudo /srv/otclient/current/server/otclient.sh remove
is 'the proxy after removing' "$(systemctl is-active otclient-proxy || true)" inactive
is 'open doors of the proxy after removing' "$(ss -Hltn 'sport = :8091' | wc -l)" 0
for left in /srv/otclient/{current,previous,releases} /etc/nginx/conf.d/otclient.conf /etc/systemd/system/otclient-proxy.service; do
  sudo test ! -e "$left" || fail "remove left $left"
done
[[ ! -r /srv/otclient/shared/assets/860/manifest.json ]] || fail 'other users of the machine can read the graphics'
sudo test -s /srv/otclient/shared/assets/860/manifest.json || fail 'remove took the graphics'
printf '\nAll of docs/hosting.md works on %s.\n' "$(uname -m)"
