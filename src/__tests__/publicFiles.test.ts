import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { publicFileProblems } from '../../scripts/check-public-files';

const text = (value: string): Buffer => Buffer.from(value);
function png(width: number, height: number): Buffer {
  const bytes = Buffer.alloc(33);
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
}
// Built from parts, so this file passes the check itself.
const hex = '0123456789abcdef'.repeat(2);

describe('public file check', () => {
  it('accepts ordinary project files', () => {
    expect(publicFileProblems('src/lib/dat.ts', text('export const x = 1; // 192.0.2.10'))).toEqual([]);
    expect(publicFileProblems('.env.tv.example', text('TV_ENTER_KEY=<secret>'))).toEqual([]);
    expect(publicFileProblems('public/icon-512.png', png(512, 512))).toEqual([]);
    expect(publicFileProblems('public/assets/760/manifest.json', text('{"files":{"dat":"Tibia.dat"}}'))).toEqual([]);
  });

  it('allows only the supplied wood picture under its name in the site and TV packages', () => {
    const wood = readFileSync('public/side-wood.png');
    for (const folder of ['public', 'dist', 'dist-tv', 'web', 'tv']) {
      const name = folder + '/side-wood.png';
      expect(publicFileProblems(name, wood)).toEqual([]);
      expect(publicFileProblems(name, png(512, 512))).toContain('a 512x512 sprite sheet');
    }
  });

  it.each([
    'public/assets/760/Tibia.dat', 'dist/assets/860/Tibia.spr', 'items.otb', 'world.otbm',
    'sprites-0a1b.bmp.lzma', 'app.ipk', 'dump.bin',
  ])('refuses %s', (name) => {
    expect(publicFileProblems(name, text('x'))).not.toEqual([]);
  });

  it.each([
    ['sheet-0123456789abcdef.png', png(32, 32)],
    ['items-0123456789abcdef.json', text('{}')],
    ['things-0123456789abcdef.json', text('{}')],
    ['picture.png', png(512, 512)],
    ['picture.png', png(384, 384)],
    ['data.json', text('{"format": "otc-web-1"}')],
    ['data.txt', Buffer.concat([text('OTBI'), Buffer.alloc(8)])],
    ['data.txt', Buffer.from([0, 0, 0, 0, 0xfe, 0, 0, 0, 0, 0, 0xff])],
  ])('recognises game data in %s', (name, bytes) => {
    expect(publicFileProblems(name, bytes)).not.toEqual([]);
  });

  it.each([
    '-----BEGIN ' + 'PRIVATE KEY-----',
    'ghp_' + 'a'.repeat(36),
    'https://game.example/enter/' + hex,
    'TV_ENTER_KEY=' + hex,
    'otclient_gate=' + hex,
    'family:$6' + '$abcdefgh1234$xyz',
    'ws://100.' + '101.102.103:8090',
    'https://box.tail1234' + '.ts.net',
  ])('refuses a secret or private address (%#)', (value) => {
    expect(publicFileProblems('notes.md', text(value))).not.toEqual([]);
  });

  it('refuses environment files, very large files, and secrets in built scripts', () => {
    expect(publicFileProblems('.env.tv.local', text('A=1'))).toEqual(['an environment file']);
    expect(publicFileProblems('a.js', Buffer.alloc(7 * 1024 * 1024))).toEqual(['larger than 6 MB']);
    expect(publicFileProblems('dist/assets/main.js', text('x="ghp_' + 'b'.repeat(36) + '"'))).toHaveLength(1);
  });
});
