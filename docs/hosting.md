# Hosting on a Linux server

This runs the client on a server behind nginx with HTTPS, so phones and the TV can play with your computer off. The layout is:

- nginx serves the static client on 443 and forwards game WebSockets to the proxy. The TV app uses `wss://<site>/ws/login` and `/ws/game`. The web build defaults to `wss://<site>/login` and `/game`.
- The proxy (`proxy/server.ts`) listens on 127.0.0.1:8090 only. It is a systemd user service.
- The OT server listens on 127.0.0.1 only. The proxy is its only client.

For **where** to host it (region, free tiers, Arm versus x86, and how to measure lag), see [hosting-where.md](hosting-where.md).

Steps marked **(sudo)** need root. Everything else runs as your normal user, and `scripts/deploy-host.sh` never uses sudo. Replace `game.example` with your domain throughout.

## One-time setup

1. **(sudo)** Create the site directory and make it yours: `sudo install -d -o "$USER" /var/www/game.example`.
2. **(sudo)** Get a certificate, for example `sudo certbot certonly --nginx -d game.example`. For the TV, check that the TV trusts the certificate (see [Play without the Mac](tv/README.md#play-without-the-mac)).
3. **(sudo)** Copy [`platforms/server/nginx-site.conf.example`](../platforms/server/nginx-site.conf.example) to `/etc/nginx/conf.d/otclient.conf`, replace the domain and paths, then run `sudo nginx -t && sudo systemctl reload nginx`. The template:
   - serves only real files, so a missing script is a 404 rather than an HTML page;
   - sends the webOS TV (user agent `Web0S`) the Chromium 79 build in `current/tv` and every other browser `current/web`;
   - proxies only `/login` and `/game`, with or without a `/ws` prefix, with Upgrade headers and a 10 minute idle timeout;
   - limits request bodies to 64 KB and rate-limits the `/playtest` POST endpoint. Delete that block if you do not run playtests. `/tv/log` and `/tv/report` stay commented out unless you run the proxy with `TV_DIAGNOSTICS=1`. `/telemetry` is a development sink and is never proxied;
   - sets HSTS, `nosniff`, `X-Frame-Options`, `Referrer-Policy` and `Permissions-Policy`;
   - has optional `allow <home-ip>; deny all;` lines.
4. Install the proxy service from [`platforms/server/otclient-proxy.service.example`](../platforms/server/otclient-proxy.service.example) as described at the top of that file. Set `WS_ALLOWED_ORIGINS=https://game.example` and the absolute path to Node 24. It sets `WS_HOST=127.0.0.1`. **(sudo)** Run `sudo loginctl enable-linger "$USER"` once so the service keeps running after you log out.

## Each deploy

```sh
DEPLOY_ROOT=/var/www/game.example scripts/deploy-host.sh
```

The script refuses uncommitted changes unless `ALLOW_DIRTY=1`. It then:

1. Runs `npm run build` and `npm run tv:build`.
2. Bundles the proxy into one `server.cjs`.
3. Writes everything to `releases/<sha>/{web,tv,proxy}`.
4. Atomically switches the `current` symlink.
5. Restarts the `otclient-proxy` user service only when the proxy bundle changed. A restart disconnects players who are in the game.
6. Keeps the newest 5 releases. Set `KEEP_RELEASES` to change this.

To roll back, point `current` at an older release: `ln -sfn releases/<old-sha> current.next && mv -Tf current.next current`, then restart the service.

Game assets in `public/assets/760` are not in git. They must exist in the checkout you deploy from, or players load them by hand.

## Hardening checklist

- **OT server on loopback only.** Bind it to 127.0.0.1. With Docker Compose, publish the ports as `"127.0.0.1:7171:7171"` and never use a bare `"7171:7171"`. Docker's published ports bypass host firewalls such as ufw.
- **Containers.** Where the image allows it, run them with `user:` set to a non-root UID, `read_only: true` plus `tmpfs: [/tmp]`, `cap_drop: [ALL]`, `security_opt: [no-new-privileges:true]`, and `mem_limit` / `pids_limit`. Keep writable data on named volumes only. The database needs a writable volume.
- **Dev ports closed.** Do not run `npm run dev` (5173) or a proxy without `WS_HOST=127.0.0.1` (8090) on the server. Run `ss -ltnp` and check that only nginx listens on a public address, on 80 and 443.
- **Oracle security list.** Allow ingress on 443 (and 80 for certificate renewal) only from your home IP, and SSH only from your home IP. Also check the instance's own iptables/firewalld rules. Oracle images ship with a host firewall in addition to the security list.
- **Updates.** **(sudo)** Run `sudo apt install unattended-upgrades && sudo dpkg-reconfigure -plow unattended-upgrades`. Then check that `systemctl list-timers apt-daily*` shows the timers as active.
- **Proxy.** `WS_ALLOWED_ORIGINS` must name exactly `https://game.example`. The proxy has no authentication of its own, so the origin allowlist and nginx are its only front.
