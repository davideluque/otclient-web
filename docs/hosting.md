# Put the client online next to a Canary server

One Linux machine runs everything. Players open a page in the browser, or the app on the TV. They install nothing.

```
browser or TV ── https, password ──> nginx :443 ──> page and graphics in /srv/otclient
                                           └──────> proxy 127.0.0.1:8091 ──> game server 127.0.0.1:7171 and 7172
```

- The page, the graphics and the connection to the game are all behind **one password**. The graphics are private: never put them on GitHub or on an open page.
- One script does the work: `otclient.sh` with `install`, `update`, `go-back` and `remove`.
- The script changes only its own things: `/srv/otclient`, `/etc/otclient`, `/etc/nginx/otclient`, the file `/etc/nginx/conf.d/otclient.conf`, the service `otclient-proxy` and the user `otweb`. It never touches the firewall, other sites or the game server.

**Where** to host it: [hosting-where.md](hosting-where.md). Replace `game.example` with your domain everywhere.

## What you need

- Linux with systemd, for example Ubuntu 24.04, with nginx, curl, openssl and certbot: `sudo apt install nginx curl openssl rsync certbot`.
- Node 24 in `/opt/node-24`, so that `/opt/node-24/bin/node --version` answers `v24...`.
- A domain that points to the machine. The ports 80 and 443 are open to the internet, no others except your SSH. No other program on the machine uses these two: `sudo ss -ltnp 'sport = :80 or sport = :443'` shows only nginx.
- The Canary server on the same machine: login on 127.0.0.1:7171, the **8.60 world** on 127.0.0.1:7172. Its own guide explains that part.
- The converted graphics, one folder with `manifest.json` ([assets-860.md](assets-860.md)).

## Install

**1. Make the package**, on the computer with this repository:

```sh
npm ci
npm run server:package
```

It prints the file and its sha256 sum. The sum shows later that the file is complete and the right one. Write it down.

**2. Copy two things to the server**, both to `/var/tmp`: the package, and the folder with the graphics. Then put the graphics in their place. You do this once:

```sh
sudo mkdir -p /srv/otclient/shared/assets/860
sudo cp -rL /var/tmp/MY-GRAPHICS/. /srv/otclient/shared/assets/860/
rm -r /var/tmp/MY-GRAPHICS
```

**3. Get the certificate** for https:

```sh
sudo certbot certonly --webroot -w /var/www/html -d game.example --deploy-hook 'systemctl reload nginx'
```

This uses nginx's default site. Without that site, use `--standalone` instead of `--webroot -w /var/www/html`, with nginx stopped for a moment.

**4. Choose the password** for the site. Use a long one. `openssl` asks for it, so it is not saved in the history of the terminal. The user name is `family`:

```sh
sudo install -d -g www-data -m 750 /etc/nginx/otclient
hash=$(openssl passwd -6) && echo "family:$hash" | sudo install -g www-data -m 640 /dev/stdin /etc/nginx/otclient/htpasswd
```

**5. Install.** Write the version and the sum that step 1 printed:

```sh
cd /var/tmp
echo "SHA256  otclient-web-VERSION.tar.gz" | sha256sum -c
tar -xzf otclient-web-VERSION.tar.gz otclient-web/server/otclient.sh
sudo bash otclient-web/server/otclient.sh install otclient-web-VERSION.tar.gz SHA256
```

The first time it makes the settings file and stops, because it does not know your domain. Write it in the line `WS_ALLOWED_ORIGINS`:

```sh
sudo nano /etc/otclient/proxy.env
```

Then run the last line of step 5 again. If something else is missing, the script says what. You can run it as often as you like.

Then ask whether the graphics are complete:

```sh
sudo /opt/node-24/bin/node /srv/otclient/current/server/check-asset-dir.ts /srv/otclient/shared/assets/860 860
```

It has to say "Good". Otherwise it says what is missing. The game also runs with an older items file, but nobody can climb with a rope then ([how to make a newer one](assets-860.md#items)). Bring it here as [new graphics](#new-graphics).

**6. Look.** Open `https://game.example/`, give the password, log in and walk.

## Update

Make a new package (step 1), copy it to `/var/tmp`, then:

```sh
sudo /srv/otclient/current/server/otclient.sh update /var/tmp/otclient-web-VERSION.tar.gz SHA256
```

The script first checks the sum, the content, and that the new proxy starts. Only then it switches. If something fails after that, it puts the old version back by itself. Players lose the connection for a moment, and the client connects again.

## Go back

```sh
sudo /srv/otclient/current/server/otclient.sh go-back
```

This returns to the version before. Run it again for the newer one. The graphics stay as they are.

## Remove

```sh
sudo /srv/otclient/current/server/otclient.sh remove
```

This removes the site, the service and the programs. The graphics, the settings, the password and the user `otweb` stay, for a later install. To delete them too, use `remove --everything`, also later: take the script from the package as in step 5. The certificate stays. Delete it with `sudo certbot delete`.

## Settings

All settings are in `/etc/otclient/proxy.env`, with an explanation of each ([example](../platforms/server/proxy.env.example)). After a change:

- the domain or `WS_PORT`: run the `update` line again, with the same package
- anything else: `sudo systemctl restart otclient-proxy`

The limits count for each home address, because the proxy knows the real address of each player. The game server sees them all as 127.0.0.1. So **never ban an IP address in the game**: that would ban everybody. Ban the account, or block the address in nginx.

Your own nginx rules go in `/etc/nginx/otclient/local.conf`, because an update writes `otclient.conf` again. For example, to let in only two homes. The first line is for the script, which checks the site from the machine itself:

```nginx
allow 127.0.0.1;
allow 203.0.113.7;
allow 198.51.100.20;
deny all;
```

Then run `sudo nginx -t && sudo systemctl reload nginx`.

### New accounts

New players can make an account and their first character on the login page, if the account service of the game server runs on this machine (127.0.0.1:7190). Its own guide explains it, with the switch that opens and closes it. This makes the way to it:

```sh
sudo install -m 644 /srv/otclient/current/server/nginx-signup.conf.example /etc/nginx/otclient/local-signup.conf
sudo nginx -t && sudo systemctl reload nginx
```

The button "New here? Make an account" shows only while the service says that it is open. It is behind the site's password, like everything else. To close the way again, delete the file and reload nginx.

### Behind Cloudflare

Not needed: the site works the same without it. With Cloudflare's proxy in front, on the free plan, the address of the machine is not shown in the domain, and Cloudflare stops floods of requests.

First install the site and see that it works. Then, **in this order**:

1. **On the server**, so that the limits keep counting for each player and not for Cloudflare:

   ```sh
   sudo install -m 644 /srv/otclient/current/server/nginx-cloudflare.conf.example /etc/nginx/otclient/local-cloudflare.conf
   sudo nginx -t && sudo systemctl reload nginx
   ```

2. **In Cloudflare**, for this domain:
   - SSL/TLS: **Full (strict)**. With "Flexible" the page only goes round in circles.
   - Network: WebSockets **on**. The game needs them.
   - No cache rule that says "Cache everything" or "Eligible for cache" for this site. The graphics are private, and Cloudflare's cache does not ask for the password.
   - "Always Use HTTPS" **off**: nginx does that itself, except for the renewal of the certificate, which needs plain http.
   - Rocket Loader and the automatic setup of Web Analytics **off**: they write into the page. Bot Fight Mode **off**: it can take the TV for a robot.
3. **Switch the proxy on** for the domain: the orange cloud in the DNS list.
4. **Check that nothing private is in the shared cache.** Run this twice, with your password. The answer must be `BYPASS` or `DYNAMIC`, never `HIT`:

   ```sh
   curl -s -u family -o /dev/null -D - https://game.example/assets/860/manifest.json | grep -i cf-cache-status
   ```

5. **Check that the addresses are right.** Log in to the game, then look: `journalctl -u otclient-proxy -n 20` must show the address of your home, as on a page like "what is my IP".

6. **Check that the certificate can still be renewed:** `sudo certbot renew --dry-run`.

**If one of these checks fails,** switch the cloud to grey at once. Players then come in directly, as before. If the graphics were in the cache (`HIT`), also press "Purge everything" in Cloudflare under Caching. Then look for the cause in peace.

**Ports:** with the cloud on, only Cloudflare has to reach the ports 80 and 443. You may close them for everybody else in the firewall of your provider, with the list of networks below; open them again before you switch the cloud to grey. Never open the ports 8091 (the proxy) and 7190 (the account service), with or without Cloudflare: nginx reaches them inside the machine.

To go back, switch the cloud to grey. The file on the server may stay: it believes the header only from Cloudflare's own networks. The list of these networks is in the file, from <https://www.cloudflare.com/ips/>.

### New graphics

Files with new content have new names, and `manifest.json` lists them. So check the new set, copy its files, and replace the list last:

```sh
NEW=/var/tmp/MY-GRAPHICS LIVE=/srv/otclient/shared/assets/860
sudo /opt/node-24/bin/node /srv/otclient/current/server/check-asset-dir.ts $NEW 860 &&
sudo rsync -rLog --chown=root:www-data --chmod=D750,F640 --exclude=/manifest.json $NEW/ $LIVE/ &&
sudo install -g www-data -m 640 $NEW/manifest.json $LIVE/manifest.next &&
sudo mv $LIVE/manifest.next $LIVE/manifest.json
```

Players get the new graphics when they load the page again. The graphics must fit the `items.otb` of the game server.

## How to connect

**A browser** on a computer or phone: open `https://game.example/` and give the user name `family` and the password. The browser remembers it for a year with a cookie, so cookies must be allowed. Then log in with the account of the game. That is a second, different password.

**The LG TV** cannot show the password question. Its app carries a secret key instead:

1. On the server, read the key: `sudo grep -oP '/enter/\K[0-9a-f]+' /etc/nginx/otclient/access.conf`
2. On the computer that installs the TV app, write in `.env.tv.local`, which git ignores:

   ```sh
   TV_ORIGIN=https://game.example
   TV_ENTER_KEY=the key
   ```

3. With the TV in Developer Mode: `npm run tv:package && npm run tv:install`

From then on the TV needs no computer. With `HOST_IP` set as well, the app asks at the start: live server or local server ([tv/README.md](tv/README.md#live-and-local-server)). `npm run tv:play` still opens the game of your own computer. First check that the TV accepts the certificate ([Play without the Mac](tv/README.md#play-without-the-mac)). The `.ipk` file contains the key: do not share it.

## Change the password

Do step 4 again. nginx uses the new password at once. A browser that already has the cookie stays logged in.

**Lock everybody out**, for example after losing a phone: change the password, then make new keys:

```sh
/srv/otclient/current/server/new-access-secrets.sh | sudo install -m 600 /dev/stdin /etc/nginx/otclient/access.conf
sudo nginx -t && sudo systemctl reload nginx
```

Every browser asks for the password again. The TV app needs the new key: package and install it again.

## Switch the password off

Then everybody who knows the address can open the page and download the graphics. The accounts of the game keep their own passwords, and the limits for each address stay.

```sh
sudo cp -p /etc/nginx/otclient/access.conf /etc/nginx/otclient/access.conf.with-password
sudo sed -i 's/^ *default "OTClient";/    default off;/' /etc/nginx/otclient/access.conf
sudo nginx -t && sudo systemctl reload nginx
```

An update reads this line, checks for an open page then, and leaves it as it is. To switch the password on again, move the copy back and reload nginx the same way.

## Check that it is closed

From another computer:

```sh
for page in / /play.html /assets/860/manifest.json /login /game /ping; do
  curl -s -o /dev/null -w "%{http_code} $page\n" "https://game.example$page"
done
```

Every line must begin with **401**, unless you switched the password off. Only the icons are open: the TV app uses one to see if the site is there, and phones fetch them when the game is put on the home screen. The content of a 401 is a small page (`door.html`) that asks for the name and the password. It is for whoever pressed Cancel, and for phones that show no question of their own to a game on the home screen.

If something does not work, on the server:

| Question | Command |
|---|---|
| Does the proxy run? | `systemctl status otclient-proxy` |
| What does it say? | `journalctl -u otclient-proxy -n 30` |
| Is nginx fine? | `sudo nginx -t` |

`game server unavailable` in the log means that the game server is down, or that `OT_LOGIN_PORT` or `OT_GAME_PORT` is wrong.

## Safety list

- [ ] `ss -ltn` shows only 22, 80 and 443 on a public address. The game (7171, 7172), the proxy (8091) and the database are on 127.0.0.1.
- [ ] Docker opens ports past the firewall. Write them as `127.0.0.1:7171:7171`, never `7171:7171`.
- [ ] With a cloud provider, its own firewall opens only 80 and 443, and SSH only for your address.
- [ ] SSH works with keys only, not with passwords.
- [ ] The site's password is long and used nowhere else. The game accounts have other passwords, and no test account keeps a short or known one.
- [ ] Security updates come by themselves: `sudo apt install unattended-upgrades`.
- [ ] `sudo certbot renew --dry-run` works.
- [ ] The game's database is backed up, with a copy on another machine.

What is already done: the proxy runs as its own user without rights, can write only to its own folder and reach only this machine. It accepts only connections from your site, at most 200 at once and 20 for each address. nginx allows about 10 wrong passwords a minute for each address. Keys and password can be read only by root and nginx.
