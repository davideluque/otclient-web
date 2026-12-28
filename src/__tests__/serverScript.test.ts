import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const REPO = resolve(import.meta.dirname, '../..');
const SCRIPT = join(REPO, 'platforms/server/otclient.sh');
const GOOD_PROXY = `require('node:http').createServer((_, res) => res.end()).listen(process.env.WS_PORT, process.env.WS_HOST);`;

// platforms/server/otclient.sh with every path below one folder. nginx,
// systemctl and curl are stand-ins; the package, the proxy check and the
// switching are real. It uses GNU tools, like the server it is made for.
describe.skipIf(process.platform !== 'linux')('otclient.sh in a rehearsal folder', { timeout: 60_000 }, () => {
  let root: string;
  const at = (name: string): string => join(root, name);
  const read = (name: string): string => readFileSync(at(name), 'utf8');
  const mode = (name: string): string => (statSync(at(name)).mode & 0o777).toString(8);
  const live = (): string => readlinkSync(at('srv/otclient/current'));
  function put(name: string, content: string, permissions = 0o644): void {
    mkdirSync(dirname(at(name)), { recursive: true });
    writeFileSync(at(name), content);
    chmodSync(at(name), permissions);
  }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'otclient-server-'));
    mkdirSync(at('opt/node-24/bin'), { recursive: true });
    symlinkSync(process.execPath, at('opt/node-24/bin/node'));
    mkdirSync(at('etc/nginx/conf.d'), { recursive: true });
    mkdirSync(at('etc/systemd/system'), { recursive: true });
    // nginx -t fails when the site file has the word BROKEN.
    put('bin/nginx', `#!/bin/sh\n! grep -qs BROKEN ${root}/etc/nginx/conf.d/*.conf\n`, 0o755);
    put('bin/systemctl', `#!/bin/sh\necho "$*" >> ${root}/systemctl.log\n`, 0o755);
    // The site asks for a password unless the file "open" exists.
    put('bin/curl', `#!/bin/sh
case "$*" in
  *https://*) if grep -q otclient_gate= || [ -e ${root}/open ]; then printf 200; else printf 401; fi ;;
  *:8091/*) [ ! -e ${root}/proxy-down ] ;;
  *:8092/*) false ;;
  *) PATH=\${PATH#${root}/bin:} exec curl "$@" ;;
esac\n`, 0o755);
    // Long waits for an answer that never comes, made short.
    put('bin/sleep', '#!/bin/sh\nexec /bin/sleep 0.05\n', 0o755);
  });
  afterEach(() => { rmSync(root, { recursive: true, force: true }); });

  function makePackage(version: string, proxy = GOOD_PROXY, change?: (folder: string) => void): [string, string] {
    const folder = at(`make-${version}/otclient-web`);
    for (const [name, content] of [['web/play.html', version], ['tv/play.html', version], ['proxy/server.cjs', proxy], ['VERSION.txt', version]]) {
      put(`make-${version}/otclient-web/${name}`, content);
    }
    cpSync(join(REPO, 'platforms/server'), join(folder, 'server'), { recursive: true });
    cpSync(join(REPO, 'scripts/check-asset-dir.ts'), join(folder, 'server/check-asset-dir.ts'));
    change?.(folder);
    const file = at(`${version}.tar.gz`);
    execFileSync('tar', ['-czf', file, '-C', dirname(folder), 'otclient-web']);
    return [file, createHash('sha256').update(readFileSync(file)).digest('hex')];
  }
  function run(...args: string[]): { status: number | null; text: string } {
    const { status, stdout, stderr } = spawnSync('bash', [SCRIPT, ...args], { encoding: 'utf8', env: { ...process.env, OTCLIENT_ROOT: root } });
    return { status, text: stdout + stderr };
  }
  /** What the owner brings: domain, certificate, password, graphics. */
  function ownersPart(): void {
    put('etc/otclient/proxy.env', 'WS_ALLOWED_ORIGINS=https://play.example\nWS_PORT=8091\n');
    put('etc/letsencrypt/live/play.example/fullchain.pem', 'x');
    put('etc/letsencrypt/live/play.example/privkey.pem', 'x');
    put('etc/nginx/otclient/htpasswd', 'family:$6$' + 'salt$hash\n');
    put('srv/otclient/shared/assets/860/manifest.json', JSON.stringify({
      format: 'otc-web-1', things: 'things-0123456789ab.dat', items: 'items-0123456789ab.json', sheets: { files: ['sheet-0123456789ab.png'] },
    }));
    for (const name of ['things-0123456789ab.dat', 'items-0123456789ab.json', 'sheet-0123456789ab.png']) put(`srv/otclient/shared/assets/860/${name}`, 'x');
  }
  function installed(): string {
    ownersPart();
    const result = run('install', ...makePackage('v1'));
    expect(result.text).toContain('Live: v1-');
    expect(result.status).toBe(0);
    return live();
  }

  it('install names everything that is missing, then works on the same line', () => {
    const line = ['install', ...makePackage('v1')];
    const first = run(...line);
    expect(first.status).toBe(1);
    for (const part of ['Your domain', 'password', 'graphics', 'manifest.json is missing']) expect(first.text).toContain(part);
    expect(existsSync(at('srv/otclient/current'))).toBe(false);
    expect(existsSync(at('etc/nginx/conf.d/otclient.conf'))).toBe(false);
    expect(readdirSync(at('srv/otclient/releases'))).toEqual([]);

    ownersPart();
    rmSync(at('srv/otclient/shared/assets/860/things-0123456789ab.dat'));
    expect(run(...line).text).toContain('things-0123456789ab.dat is missing');
    ownersPart();
    const keys = read('etc/nginx/otclient/access.conf');
    expect(run(...line).status).toBe(0);
    expect(run(...line).status).toBe(0);
    expect(read('etc/nginx/otclient/access.conf')).toBe(keys);
    expect(read('etc/nginx/conf.d/otclient.conf')).toContain('server_name play.example;');
    expect(read('etc/nginx/conf.d/otclient.conf')).not.toContain('game.example');
    expect(existsSync(at('srv/otclient/previous'))).toBe(false);
  });

  it('closes the keys, the password, the settings and the graphics to other users', () => {
    installed();
    expect(mode('etc/nginx/otclient/access.conf')).toBe('600');
    expect(mode('etc/nginx/otclient/htpasswd')).toBe('640');
    expect(mode('etc/otclient/proxy.env')).toBe('640');
    expect(mode('etc/nginx/otclient')).toBe('750');
    expect(mode('srv/otclient/shared/assets/860')).toBe('750');
    expect(mode('srv/otclient/shared/assets/860/manifest.json')).toBe('640');
  });

  it('refuses a password file with a password in clear text', () => {
    ownersPart();
    put('etc/nginx/otclient/htpasswd', 'family:$6$' + 'salt$hash\nguest:{PLAIN}hello\n');
    expect(run('install', ...makePackage('v1')).text).toContain('A valid password');
  });

  it('does not change files that a link in the graphics points to', () => {
    ownersPart();
    put('elsewhere/secret', 'x', 0o600);
    symlinkSync(at('elsewhere/secret'), at('srv/otclient/shared/assets/860/link'));
    expect(run('install', ...makePackage('v1')).text).toContain('contains links');
    expect(mode('elsewhere/secret')).toBe('600');
  });

  it('updates, goes back and forward, and keeps two versions', () => {
    const v1 = installed();
    expect(run('update', ...makePackage('v2')).status).toBe(0);
    const v2 = live();
    expect(v2).toContain('v2-');
    expect(run('go-back').status).toBe(0);
    expect(live()).toBe(v1);
    expect(run('go-back').status).toBe(0);
    expect(live()).toBe(v2);
    expect(run('update', ...makePackage('v3')).status).toBe(0);
    expect(readdirSync(at('srv/otclient/releases')).sort()).toEqual([v2, live()].map((name) => name.slice('releases/'.length)).sort());
  });

  it('refuses a damaged, incomplete or linked package and stays on the old version', () => {
    const v1 = installed();
    const releases = readdirSync(at('srv/otclient/releases'));
    const [file, sum] = makePackage('v2');
    expect(run('update', file, sum.replace(/./, (c) => (c === '0' ? '1' : '0'))).text).toContain('sum is wrong');
    expect(run('update', ...makePackage('v3', GOOD_PROXY, (folder) => rmSync(join(folder, 'tv/play.html')))).text).toContain('has no tv/play.html');
    expect(run('update', ...makePackage('v4', GOOD_PROXY, (folder) => symlinkSync('/etc', join(folder, 'web/etc')))).text).toContain('links');
    expect(run('update', ...makePackage('v5', 'throw Error("no start")')).text).toMatch(/no start[\s\S]*does not start/);
    expect(live()).toBe(v1);
    expect(readdirSync(at('srv/otclient/releases'))).toEqual(releases);
  });

  it('puts everything back when nginx, the proxy or the password fails after the switch', () => {
    const v1 = installed();
    const files = ['etc/nginx/conf.d/otclient.conf', 'etc/nginx/otclient/security-headers.conf', 'etc/systemd/system/otclient-proxy.service'];
    const before = files.map(read);
    const broken = makePackage('v2', GOOD_PROXY, (folder) => writeFileSync(join(folder, 'server/nginx-site.conf.example'), 'BROKEN'));
    expect(run('update', ...broken).text).toContain('nginx does not accept');
    const good = makePackage('v3');
    put('open', '');
    const open = run('update', ...good);
    expect(open.status).toBe(1);
    expect(open.text).toContain('without the password answers 200, not 401');
    expect(open.text).toContain('everything is as before');
    rmSync(at('open'));
    put('proxy-down', '');
    expect(run('update', ...good).text).toContain('The proxy does not answer');
    rmSync(at('proxy-down'));
    // The old proxy and nginx keep the old port together.
    put('etc/otclient/proxy.env', 'WS_ALLOWED_ORIGINS=https://play.example\nWS_PORT=8092\n');
    expect(run('update', ...good).status).toBe(1);
    expect(before[2]).toContain('WS_PORT=8091');
    put('etc/otclient/proxy.env', 'WS_ALLOWED_ORIGINS=https://play.example\nWS_PORT=8091\n');
    expect(live()).toBe(v1);
    expect(files.map(read)).toEqual(before);
    expect(run('update', ...good).status).toBe(0);
  });

  it('updates and goes back with the password switched off, and wants the site to be what the file says', () => {
    const first = installed();
    const keys = read('etc/nginx/otclient/access.conf'), off = keys.replace('default "OTClient";', 'default off;');
    expect(off).not.toBe(keys);
    put('etc/nginx/otclient/access.conf', off, 0o600);
    // nginx still asks: that is not what the file says.
    const closed = run('update', ...makePackage('v2'));
    expect(closed.text).toContain('answers 401, not 200');
    expect(live()).toBe(first);

    put('open', '');
    const result = run('update', ...makePackage('v2'));
    expect(result.text).toContain('open to everybody, the password is switched off');
    expect(live()).toContain('v2');
    expect(read('etc/nginx/otclient/access.conf')).toBe(off);
    expect(run('go-back').status).toBe(0);
    expect(live()).toBe(first);
  });

  it('keeps the new version when only the cleaning up after it fails', () => {
    installed();
    put('bin/mv', `#!/bin/sh\ncase "$*" in *previous*) exit 1 ;; esac\nexec /bin/mv "$@"\n`, 0o755);
    expect(run('update', ...makePackage('v2')).status).toBe(1);
    expect(live()).toContain('v2-');
    expect(read(`srv/otclient/${live()}/web/play.html`)).toBe('v2');
  });

  it('remove keeps what is yours, and --everything takes it too', () => {
    installed();
    put('etc/nginx/conf.d/other.conf', 'other site');
    const result = run('remove');
    expect(result.status).toBe(0);
    expect(result.text).toContain('Still here');
    for (const gone of ['etc/nginx/conf.d/otclient.conf', 'etc/systemd/system/otclient-proxy.service', 'srv/otclient/releases']) {
      expect(existsSync(at(gone))).toBe(false);
    }
    expect(existsSync(at('srv/otclient/shared/assets/860/manifest.json'))).toBe(true);
    expect(read('systemctl.log')).toContain('disable --now --quiet otclient-proxy');
    expect(run('remove').status).toBe(0);
    expect(run('remove', '--everything').status).toBe(0);
    for (const gone of ['srv/otclient', 'etc/otclient', 'etc/nginx/otclient']) expect(existsSync(at(gone))).toBe(false);
    expect(read('etc/nginx/conf.d/other.conf')).toBe('other site');
    // No call for a service that is not ours, apart from asking nginx to read its files again.
    for (const call of read('systemctl.log').trim().split('\n')) expect(call).toMatch(/otclient-proxy$|^daemon-reload$|^(reload|is-active --quiet) nginx$/);
  });
});
