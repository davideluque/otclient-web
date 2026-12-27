import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { packageProblems } from '../../scripts/make-server-package';

describe('content of the server package', () => {
  let folder: string;
  beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'package-')); });
  afterEach(() => { rmSync(folder, { recursive: true, force: true }); });
  function put(name: string, content: string | Buffer = 'x'): void {
    mkdirSync(dirname(join(folder, name)), { recursive: true });
    writeFileSync(join(folder, name), content);
  }

  it('accepts the pages, the proxy and the server files', () => {
    for (const name of ['web/jamera.html', 'web/assets/main-a1b2c3d4.js', 'web/assets/spells/heal.webp', 'proxy/server.cjs',
      'server/otclient.sh', 'server/nginx-site.conf.example', 'VERSION.txt']) put(name);
    expect(packageProblems(folder)).toEqual([]);
  });

  it.each([
    'web/Tibia.dat', 'web/assets/Tibia.spr', 'tv/Tibia.pic', 'web/items.otb', 'tv/world.otbm',
    'web/sheet-0123456789abcdef.png', 'web/assets/860/anything.png', 'tv/assets/760/manifest.json', 'web/.env.local',
  ])('refuses %s', (name) => {
    put(name);
    expect(packageProblems(folder).join('\n')).toContain(name);
  });

  it('refuses a sprite sheet and a graphics list under another name', () => {
    const png = Buffer.alloc(33);
    png.writeUInt32BE(512, 16);
    png.writeUInt32BE(512, 20);
    put('web/picture.png', png);
    put('web/list.json', '{"format": "otc-web-1"}');
    expect(packageProblems(folder)).toHaveLength(2);
  });

  it('refuses a link, which could bring in a file from elsewhere', () => {
    symlinkSync('/etc/hostname', join(folder, 'page.html'));
    expect(packageProblems(folder)).toEqual(['page.html: a link or a special file']);
  });
});
