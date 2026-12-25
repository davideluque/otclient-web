# Hosting on a Linux server

This runs the client on a server behind nginx with HTTPS, so phones, computers and the TV can play with your own computer off.

- **nginx** serves the client on 443 and forwards game WebSockets to the proxy. Everything is behind one password, because the Tibia files must never be public.
- **The proxy** listens on 127.0.0.1:8090 as a systemd user service. It connects only to the game server named in its settings.
- **The game server** listens on 127.0.0.1. The proxy is its only client.

For **where** to host it, see [hosting-where.md](hosting-where.md). Steps marked **(sudo)** need root. Replace `game.example` with your domain everywhere.

## What you need

- Linux with systemd, nginx 1.24 or newer, `openssl`, `rsync`, `git` and Node 24. The commands below assume Debian or Ubuntu, where nginx runs as `www-data`.
- A domain that points to the server, with ports 80 and 443 reachable by the players.
- The game server running on the same machine.
- The converted Tibia files: a private directory with `manifest.json` and the files it lists. Keep it outside every git checkout, and never commit or upload it anywhere else.

## Set up once

1. **(sudo)** Create the site directory and make it yours:

   ```sh
   sudo install -d -o "$USER" /var/www/game.example
   sudo install -d /var/www/letsencrypt /etc/nginx/otclient
   ```

2. **(sudo)** Get a certificate. This needs no running site and stops nginx for a moment:

   ```sh
   sudo certbot certonly --standalone -d game.example --pre-hook 'systemctl stop nginx' --post-hook 'systemctl start nginx'
   ```

   Then check that the TV trusts it (see [Play without the Mac](tv/README.md#play-without-the-mac)). To renew without the short stop, run `sudo certbot certonly --webroot -w /var/www/letsencrypt -d game.example --deploy-hook 'systemctl reload nginx'` once step 6 is done.

3. **(sudo)** Create the password file. Players type the user name `family` and the password you choose. Use a long password: it protects the whole site.

   ```sh
   printf 'family:%s\n' "$(openssl passwd -6)" | sudo install -o root -g www-data -m 640 /dev/stdin /etc/nginx/otclient/htpasswd
   ```

   `openssl` asks for the password, so it does not end up in your shell history.

4. **(sudo)** Create the two secrets, a cookie value and the TV's entry key. nginx reads this file as root, so nobody else needs access:

   ```sh
   platforms/server/new-access-secrets.sh | sudo install -m 600 /dev/stdin /etc/nginx/otclient/access.conf
   ```

5. **(sudo)** Install the nginx files:

   ```sh
   sudo install -m 644 platforms/server/nginx-security-headers.conf.example /etc/nginx/otclient/security-headers.conf
   sed 's/game\.example/YOUR.DOMAIN/g' platforms/server/nginx-site.conf.example | sudo install -m 644 /dev/stdin /etc/nginx/conf.d/otclient.conf
   ```

6. **(sudo)** Check and load them: `sudo nginx -t && sudo systemctl reload nginx`.

7. Review the game server's settings in [Game server settings](#game-server-settings), then restart the game server.

8. Do the first deploy (next section). It ends by saying that the proxy service is missing. That is expected.

9. Install the proxy service. Edit the domain, the Node path and the two `OT_*_PORT` values, which must match the ports the game server publishes:

   ```sh
   mkdir -p ~/.config/systemd/user
   cp platforms/server/otclient-proxy.service.example ~/.config/systemd/user/otclient-proxy.service
   "${EDITOR:-nano}" ~/.config/systemd/user/otclient-proxy.service
   systemctl --user daemon-reload && systemctl --user enable --now otclient-proxy
   sudo loginctl enable-linger "$USER"   # (sudo) keeps it running after you log out
   ```

10. Run the checks in [Check it](#check-it).

## Deploy

From a clean checkout of the version you want:

```sh
npm ci
DEPLOY_ROOT=/var/www/game.example ASSETS_860_DIR=/path/to/converted-assets scripts/deploy-host.sh
```

The script never uses sudo and refuses uncommitted changes unless `ALLOW_DIRTY=1`. It:

1. Stops if the asset directory is missing, incomplete or inside a git checkout. Every file that `manifest.json` names must be there.
2. Builds the web and TV clients for protocol 8.60. Set `VITE_CLIENT_VERSION` for another one.
3. Writes `releases/<sha>/{web,tv,proxy}`. Tibia files are never part of a build or a release.
4. Copies the Tibia files once to `shared/assets/860/`, new files first and `manifest.json` last.
5. Switches the `current` symlink.
6. Restarts `otclient-proxy` only when the proxy changed. This disconnects players for a moment, and the browser gets close code 1012.
7. Keeps the newest 5 releases (`KEEP_RELEASES`).

The living town behind the login is drawn once from the same private files and the server's map, into the converted set. Without it the login has a plain night background.

```bash
npm run assets:login-scene -- /path/to/converted-assets /path/to/server/data
```

Then deploy with `ASSETS_860_DIR` as above. It needs the map of the server this was made for; with another map, choose a place in `scripts/make-login-scene.ts`.

Leave `ASSETS_860_DIR` out to deploy only code. The published Tibia files stay.

### Update only the Tibia files

```sh
ASSETS_ONLY=1 DEPLOY_ROOT=/var/www/game.example ASSETS_860_DIR=/path/to/converted-assets scripts/deploy-host.sh
```

Players get the new set when they reload. Files that only the previous set used stay until the next deploy with `ASSETS_860_DIR`, because players who are in the game may still need them. Run the command twice to remove them at once. The files must match the game server's `items.otb`, so update both together.

### Update the nginx file

A release can bring a new `platforms/server/nginx-site.conf.example`. Compare it with your installed file, take over what is new, then run `sudo nginx -t && sudo systemctl reload nginx`. **(sudo)**

With a file from before 25 December 2026, change `(login|game)` to `(login|game|ping)` in the line that begins with `location ~ ^/(ws/)?`. Without it the game works as before, and the ping readout shows an estimate, marked with `~`.

### Roll back

```sh
cd /var/www/game.example && ls -t releases
ln -sfn releases/<old-sha> current.next && mv -Tf current.next current
systemctl --user restart otclient-proxy
```

This does not touch the Tibia files. To roll those back, run the asset update with the old directory, so keep a copy of it.

## Check it

`curl` asks for the password when you give only a user name.

```sh
SITE=https://game.example
# Each of these must print 401.
for path in /jamera.html /assets/860/manifest.json /login /ws/game; do
  curl -s -o /dev/null -w "%{http_code} $path\n" "$SITE$path"
done
# 200: the only open page, used by the TV app to see whether the site is up.
curl -s -o /dev/null -w '%{http_code}\n' $SITE/icon-180.png
# 200 and one Set-Cookie line. The cookie goes to a private file for the next checks.
jar=$(mktemp)
curl -s -c "$jar" -u family -o /dev/null -D - $SITE/jamera.html | grep -iE '^(HTTP|set-cookie: otclient_gate)' | cut -c1-25
# 200 with "private, no-cache".
curl -s -b "$jar" -o /dev/null -D - $SITE/assets/860/manifest.json | grep -iE '^(HTTP|cache-control)'
# 101: a WebSocket through nginx and the proxy. curl then waits, and stops after 3 seconds.
curl -s --http1.1 -m 3 -b "$jar" -o /dev/null -D - -H "Origin: $SITE" -H 'Connection: Upgrade' -H 'Upgrade: websocket' \
  -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' $SITE/ws/game | head -1
rm -f "$jar"
# On the server: 200, and a log line with the address you connected from (your public one if you ran the checks at home).
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8090/healthz
journalctl --user -u otclient-proxy -n 5 -o cat
# Only 22, 80 and 443 may listen on a public address.
ss -ltn
```

Then open `https://game.example/jamera.html` in a browser, log in and walk.

If the log says `game server unavailable`, the game server is down or `OT_LOGIN_PORT` / `OT_GAME_PORT` are wrong. If the service does not start, `journalctl --user -u otclient-proxy` names the bad setting.

## The TV app

The TV cannot show a password prompt. Its app opens `https://game.example/enter/<key>`, which sets the same cookie as the password does and continues to the game. nginx does not log that address.

1. **(sudo)** Read the key: `sudo grep -oP '/enter/\K[0-9a-f]+' /etc/nginx/otclient/access.conf`.
2. On the computer that packages the app, put it in `.env.tv.local`, which git ignores:

   ```sh
   TV_ORIGIN=https://game.example
   TV_ENTER_KEY=<key>
   ```

3. Run `npm run tv:package && npm run tv:install` with the TV in Developer Mode. See [tv/README.md](tv/README.md#play-without-the-mac).

The packaged app contains the key, so do not share the `.ipk` file.

## Change the password or the secrets

- **Password:** repeat step 3. Browsers that already have the cookie stay logged in.
- **Lock everybody out**, for example after a device is lost: repeat steps 3 and 4 and reload nginx. Every browser then asks for the password again, and the TV app must be packaged again with the new key.

nginx allows about 10 password guesses a minute per address. It never slows down a browser that holds the cookie. Browsers must therefore accept cookies for the site.

## Game server settings

The game server sees every player with the proxy's address, 127.0.0.1 or the Docker gateway. Its per-address protections would therefore hit all players at once. The proxy knows the real address and limits each one, so relax these values in the server's `config.lua`:

| Setting | Default | Use | Why |
|---|---|---|---|
| `maxConnectionsPerIP` | 10 | 250 | With 10, the eleventh connection is refused, whoever it is. Keep it above the proxy's own total, `WS_MAX_CONNECTIONS` (200). |
| `connectionRateLimitAllowed` | 10 | 200 | More than this many connections in quick succession block the address for 3 seconds up to 5 minutes. After a restart all players reconnect at the same moment. |
| `bruteForceIpFailures` | 20 | 100 | This many wrong passwords in a minute, from all players together, block every login for `bruteForceBlockSeconds` (300). The game port checks passwords too, and the proxy allows one address 30 connections a minute, 10 of them logins. With 20, one person could lock everybody out. |
| `bruteForceAccountFailures` | 5 | 5 | Keep it. It is what stops guessing on one account. |

Two effects remain. Five wrong passwords on an account lock that account for five minutes for everybody, including its owner. And **never ban an IP address in the game**: it would ban the proxy, so all players. Ban the account, or block the address in nginx with `deny`. Find the real address in the proxy's log.

If the server is reachable without the proxy as well, these relaxed values apply there too. Keep its ports on 127.0.0.1.

## Proxy settings

Set these in the service file. The proxy checks them at start.

| Variable | Default in production | Meaning |
|---|---|---|
| `WS_MAX_CONNECTIONS` | 200 | All connections together |
| `WS_MAX_CONNECTIONS_PER_IP` | 20 | Open connections from one address, for example a household. An IPv6 /64 network counts as one address |
| `WS_CONNECTS_PER_IP_PER_MINUTE` | 30 | New connections from one address |
| `WS_LOGINS_PER_IP_PER_MINUTE` | 10 | New connections to `/login` from one address |
| `WS_TRUSTED_PROXIES` | loopback | Whose `X-Real-IP` header is believed. With the proxy in Docker, add the Docker gateway |
| `WS_IDLE_TIMEOUT_MS` | 300000 | Closes a session without game traffic |
| `PLAYTEST_FILE`, `TELEMETRY_FILE` | off | The development sinks run in production only when these are set |

The ping readout uses a second small connection to `/ping`. It opens no game connection and has the same limits, but is counted apart, so it takes no place from a player.

0 switches a limit off. Without `NODE_ENV=production` the limits are off and the sinks are on. The proxy logs one line when a connection opens and one when it closes, with the address, the path, the duration and the reason. Connections to `/ping` are not logged. It never logs game data. `proxy/bridge.ts` lists the WebSocket close codes.

## Hardening checklist

- **OT server on loopback only.** Bind it to 127.0.0.1. With Docker Compose, publish the ports as `"127.0.0.1:7171:7171"` and never use a bare `"7171:7171"`. Docker's published ports bypass host firewalls such as ufw.
- **Containers.** Where the image allows it, run them with `user:` set to a non-root UID, `read_only: true` plus `tmpfs: [/tmp]`, `cap_drop: [ALL]`, `security_opt: [no-new-privileges:true]`, and `mem_limit` / `pids_limit`. Keep writable data on named volumes only. The database needs a writable volume.
- **Dev ports closed.** Do not run `npm run dev` (5173) or a proxy without `WS_HOST=127.0.0.1` (8090) on the server. Run `ss -ltnp` and check that only nginx listens on a public address, on 80 and 443.
- **Oracle security list.** Allow ingress on 443 (and 80 for certificate renewal) only from your home IP, and SSH only from your home IP. Also check the instance's own iptables/firewalld rules. Oracle images ship with a host firewall in addition to the security list.
- **Updates.** **(sudo)** Run `sudo apt install unattended-upgrades && sudo dpkg-reconfigure -plow unattended-upgrades`. Then check that `systemctl list-timers apt-daily*` shows the timers as active.
- **Proxy.** `WS_ALLOWED_ORIGINS` must name exactly `https://game.example`. The proxy has no authentication of its own. The nginx password gate and the origin allowlist are its only front, so keep `WS_HOST=127.0.0.1`.
