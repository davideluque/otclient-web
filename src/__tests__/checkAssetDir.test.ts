import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assetProblems } from '../../scripts/check-asset-dir';

describe('asset directory check before a deploy', () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'assets-')); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
  const put = (name: string, content = 'x'): void => writeFileSync(join(dir, name), content);
  const manifest = (value: unknown): void => put('manifest.json', JSON.stringify(value));
  const converted = {
    format: 'otc-web-1',
    things: 'things-0123456789ab.dat',
    items: 'items-0123456789ab.json',
    sheets: { files: ['sheet-0123456789ab.png'] },
  };

  it('accepts a complete converted set', () => {
    manifest(converted);
    for (const name of [converted.things, converted.items, converted.sheets.files[0]]) put(name);
    expect(assetProblems(dir, '860')).toEqual([]);
  });

  it('refuses a missing manifest and one without files', () => {
    expect(assetProblems(dir, '860')).toHaveLength(1);
    manifest({});
    expect(assetProblems(dir, '860')).toHaveLength(1);
    expect(assetProblems(dir, '760')).toHaveLength(3);
    manifest(null);
    expect(assetProblems(dir, '760')).toHaveLength(3);
    manifest({ ...converted, sheets: { files: [] } });
    expect(assetProblems(dir, '860')).toEqual(['manifest.json lists no sprite sheets']);
  });

  it('names every missing or empty file', () => {
    manifest(converted);
    put(converted.things);
    put(converted.items, '');
    expect(assetProblems(dir, '860')).toEqual([
      'items-0123456789ab.json is missing or empty',
      'sheet-0123456789ab.png is missing or empty',
    ]);
  });

  it('refuses 8.60 names without a hash and names that leave the directory', () => {
    manifest({ ...converted, things: 'things.dat', items: '../items-0123456789ab.json' });
    put('things.dat');
    put(converted.sheets.files[0]);
    expect(assetProblems(dir, '860')).toEqual([
      'things.dat has no content hash in its name',
      'manifest.json has an invalid file name: "../items-0123456789ab.json"',
    ]);
  });

  it('keeps accepting plain 7.6 files', () => {
    manifest({ files: { dat: 'Tibia.dat', spr: 'Tibia.spr', otb: 'items.otb' } });
    put('Tibia.dat');
    put('Tibia.spr');
    expect(assetProblems(dir, '760')).toEqual(['items.otb is missing or empty']);
    put('items.otb');
    expect(assetProblems(dir, '760')).toEqual([]);
  });
});
