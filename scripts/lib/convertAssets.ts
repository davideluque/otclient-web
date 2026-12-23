// Turns the official client's appearances and sprite sheets into the file set
// of docs/assets-860.md, following a server's items.otb where the two differ.

import { createHash, randomUUID } from 'node:crypto';
import { closeSync, existsSync, openSync, readFileSync, readSync, rmSync, writeSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseOtbm } from '../../src/lib/otbm';
import { subTypeServerIds, type OtbFile, type OtbItem } from '../../src/lib/otb';
import {
  CELL_BYTES, copyCell, decodeSheet, parseAppearances, parseCatalog, spriteCells,
  type Appearance, type AppearanceGroup, type Appearances, type Catalog,
} from './officialAppearances';
import { compareWithServer, type MatchReport } from './assetMatch';
import { isInside, openAssetOutput, OutputRefused } from './assetOutput';
import { writeDat, type AnimationSpec, type GroupSpec, type ThingSpec } from './assetWriter';
import { appearanceAttrs, isBlankHash, otbItemAttrs } from './itemAttributes';
import { orderByMap } from './mapOrder';
import { readLookTypes, readServerData } from './serverFiles';
import { extractRoles } from './serverRoles';
import { CELLS_PER_SHEET, packWebAssets } from './webAssets';

/**
 * Unique 32x32 cells, numbered from 1 in the order they arrive. The pixels
 * go to a temporary file: a full set is several gigabytes uncompressed.
 */
class CellPool {
  private readonly path: string;
  private readonly file: number;
  private readonly known = new Map<string, number>();
  private readonly buffer = Buffer.alloc(CELL_BYTES);

  constructor(path: string) {
    this.path = path;
    this.file = openSync(path, 'wx+', 0o600);
  }
  get size(): number { return this.known.size; }

  add(cell: Uint8Array): number {
    const key = createHash('md5').update(cell).digest('base64');
    const known = this.known.get(key);
    if (known !== undefined) return known;
    const id = this.known.size + 1;
    writeSync(this.file, cell, 0, CELL_BYTES, (id - 1) * CELL_BYTES);
    this.known.set(key, id);
    return id;
  }
  /** The same buffer every time; copy it to keep it. */
  read(id: number): Uint8Array {
    if (id === 0) return this.buffer.fill(0);
    readSync(this.file, this.buffer, 0, CELL_BYTES, (id - 1) * CELL_BYTES);
    return this.buffer;
  }
  dispose(): void {
    closeSync(this.file);
    rmSync(this.path, { force: true });
  }
}

/** Official sprite id to its cells in the pool, bottom right cell first. */
type SpriteCells = Map<number, { width: number; height: number; cells: number[] }>;

function usedSpriteIds(appearances: Appearances): Set<number> {
  const used = new Set<number>();
  for (const list of Object.values(appearances) as Array<Map<number, Appearance>>) {
    for (const { groups } of list.values()) for (const { spriteIds } of groups) for (const id of spriteIds) if (id) used.add(id);
  }
  return used;
}

/** Sprites no sheet contains come back in `missing` and show the placeholder. */
function loadSprites(
  officialDir: string, catalog: Catalog, used: ReadonlySet<number>, pool: CellPool, placeholder: number,
  log: (line: string) => void,
): { sprites: SpriteCells; missing: number[] } {
  const sprites: SpriteCells = new Map();
  const cell = new Uint8Array(CELL_BYTES);
  catalog.sheets.forEach((sheet, index) => {
    if (index > 0 && index % 1000 === 0) log(`  ${index} of ${catalog.sheets.length} sheets read`);
    const ids: number[] = [];
    for (let id = sheet.firstspriteid; id <= sheet.lastspriteid; id++) if (used.has(id)) ids.push(id);
    if (ids.length === 0) return;
    const pixels = decodeSheet(readFileSync(join(officialDir, sheet.file)));
    const [width, height] = spriteCells(sheet);
    for (const id of ids) {
      const cells: number[] = [];
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        cells.push(copyCell(pixels, sheet, id, x, y, cell) ? pool.add(cell) : 0);
      }
      sprites.set(id, { width, height, cells });
    }
  });
  const missing = [...used].filter((id) => !sprites.has(id)).sort((a, b) => a - b);
  for (const id of missing) sprites.set(id, { width: 1, height: 1, cells: [placeholder] });
  return { sprites, missing };
}

function animationSpec({ animation }: AppearanceGroup): AnimationSpec | undefined {
  if (!animation) return undefined;
  return {
    async: !animation.synchronized,
    loopCount: animation.loopType === 1 ? Math.max(1, animation.loopCount) : animation.loopType,
    startPhase: animation.randomStart ? -1 : Math.min(animation.startPhase, animation.durations.length - 1),
    durations: animation.durations,
  };
}

function groupSpec(group: AppearanceGroup, sprites: SpriteCells): GroupSpec {
  const phases = Math.max(1, group.animation?.durations.length ?? 1);
  const pieces = group.spriteIds.map((id) => sprites.get(id));
  const width = Math.max(1, ...pieces.map((piece) => piece?.width ?? 1));
  const height = Math.max(1, ...pieces.map((piece) => piece?.height ?? 1));
  const spriteIds: number[] = [];
  for (const piece of pieces) for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    spriteIds.push(piece && x < piece.width && y < piece.height ? piece.cells[y * piece.width + x] : 0);
  }
  return {
    type: group.kind === 1 ? 1 : 0, width, height, layers: group.layers,
    patternX: group.patternX, patternY: group.patternY, patternZ: group.patternZ,
    phases, animation: animationSpec(group), spriteIds,
  };
}

/** A grey square with a darker frame and cross: "the game files do not have this". */
function placeholderCell(): Uint8Array {
  const cell = new Uint8Array(CELL_BYTES);
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
    const inside = x > 3 && x < 28 && y > 3 && y < 28;
    if (!inside) continue;
    const line = x === 4 || x === 27 || y === 4 || y === 27 || x === y || x === 31 - y;
    cell.set(line ? [90, 90, 90, 255] : [150, 150, 150, 255], (y * 32 + x) * 4);
  }
  return cell;
}

export interface ConvertOptions {
  officialDir: string;
  serverDir: string;
  outDir: string;
  force?: boolean;
  log?: (line: string) => void;
}

export interface ConvertResult {
  report: MatchReport;
  sheets: number;
  /** Sheets that hold every sprite of the items on the server's map. */
  mapSheets: number;
  spriteCount: number;
  bytes: number;
  unresolvedRoles: string[];
}

export async function convertAssets(options: ConvertOptions): Promise<ConvertResult> {
  const { officialDir, serverDir, outDir, log = () => {} } = options;
  for (const source of [officialDir, serverDir]) {
    if (await isInside(outDir, source)) throw new OutputRefused(`${outDir} is inside ${source}, which is only read.`);
  }
  const output = await openAssetOutput(outDir, options.force ?? false);
  log('Reading the server data and the appearances');
  const { otb, data } = await readServerData(serverDir);
  const roles = extractRoles(data, otb);
  const catalog = parseCatalog(await readFile(join(officialDir, 'catalog-content.json'), 'utf8'));
  const appearances = parseAppearances(await readFile(join(officialDir, catalog.appearances)));

  const pool = new CellPool(join(outDir, `.cells-${randomUUID()}.tmp`));
  try {
    log(`Reading ${catalog.sheets.length} sprite sheets`);
    const placeholder = pool.add(placeholderCell());
    const { sprites, missing } = loadSprites(officialDir, catalog, usedSpriteIds(appearances), pool, placeholder, log);
    const lookTypes = await readLookTypes(serverDir);
    const firstFrame = (clientId: number) => {
      const group = appearances.objects.get(clientId)?.groups[0];
      return group && group.spriteIds.slice(0, group.layers).flatMap((id) => sprites.get(id)?.cells ?? [0]);
    };
    // A blank hash next to a blank first frame is agreement: later frames may still show something.
    const hidden = new Set(otb.items.filter(({ clientId, spriteHash }) =>
      isBlankHash(spriteHash) && firstFrame(clientId)?.some((cell) => cell !== 0)).map(({ clientId }) => clientId));
    const things = buildThings(otb, appearances, sprites, placeholder, Math.max(0, ...lookTypes), hidden);

    // Sprite numbers follow the order things are first needed in.
    const mapOrder = orderByMap(await readMapTiles(serverDir, otb), (clientId) =>
      new Set(Array.from(things.items.at(clientId - 100)?.groups[0].spriteIds ?? [])).size);
    const numbers = new Map<number, number>([[0, 0]]);
    const poolIds = [0];
    const number = (thing: ThingSpec) => {
      for (const { spriteIds } of thing.groups) for (let i = 0; i < spriteIds.length; i++) {
        if (numbers.has(spriteIds[i])) continue;
        numbers.set(spriteIds[i], poolIds.length);
        poolIds.push(spriteIds[i]);
      }
    };
    for (const clientId of mapOrder) number(things.items[clientId - 100]);
    const mapSheets = Math.ceil((poolIds.length - 1) / CELLS_PER_SHEET);
    [things.missiles, things.effects, things.items, things.creatures].forEach((list) => list.forEach(number));
    for (const list of Object.values(things)) for (const thing of list) for (const group of thing.groups) {
      group.spriteIds = Array.from(group.spriteIds, (id) => numbers.get(id)!);
    }

    log(`Writing ${Math.ceil((poolIds.length - 1) / CELLS_PER_SHEET)} sheets with ${poolIds.length - 1} different cells`);
    const manifest = await packWebAssets({
      things: writeDat({ ...things, web: true }), items: roles.json,
      spriteCount: poolIds.length - 1, readCell: (id) => pool.read(poolIds[id]), emit: output.emit,
    });
    await output.finish();

    log('Comparing with items.otb');
    const report = compareWithServer({
      otb, appearances, lookTypes, firstFrame, hidden, missingSprites: missing,
      readCell: (id) => pool.read(id),
    });
    return {
      report, sheets: manifest.sheets.count, mapSheets, spriteCount: manifest.sheets.spriteCount,
      bytes: output.bytesWritten(), unresolvedRoles: roles.unresolved,
    };
  } finally {
    pool.dispose();
  }
}

function buildThings(
  otb: OtbFile, appearances: Appearances, sprites: SpriteCells, placeholder: number, highestLookType: number,
  hidden: ReadonlySet<number>,
) {
  const missing = (attrs: number[] = []): ThingSpec => ({ attrs, groups: [{ spriteIds: [placeholder] }] });
  const items = new Map<number, OtbItem>();
  for (const item of otb.items) if (item.clientId >= 100) items.set(item.clientId, item);

  const itemThing = (id: number): ThingSpec => {
    const item = items.get(id);
    const appearance = appearances.objects.get(id);
    if (appearance && hidden.has(id)) return { attrs: appearanceAttrs(appearance.flags, item), groups: [{ spriteIds: [0] }] };
    if (appearance?.groups.length) {
      return { attrs: appearanceAttrs(appearance.flags, item), groups: [groupSpec(appearance.groups[0], sprites)] };
    }
    if (item && isBlankHash(item.spriteHash)) return { attrs: otbItemAttrs(item), groups: [{ spriteIds: [0] }] };
    return missing(item && otbItemAttrs(item));
  };
  const otherThing = (list: Map<number, Appearance>) => (id: number): ThingSpec => {
    const appearance = list.get(id);
    if (!appearance?.groups.length) return missing();
    return { attrs: appearanceAttrs(appearance.flags), groups: appearance.groups.map((group) => groupSpec(group, sprites)) };
  };
  const list = (first: number, last: number, make: (id: number) => ThingSpec) =>
    Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => make(first + i));
  const { outfits, effects, missiles } = appearances;
  return {
    items: list(100, Math.max(99, ...[...items.keys()]), itemThing),
    creatures: list(1, Math.max(highestLookType, ...outfits.keys()), otherThing(outfits)),
    effects: list(1, Math.max(0, ...effects.keys()), otherThing(effects)),
    missiles: list(1, Math.max(0, ...missiles.keys()), otherThing(missiles)),
  };
}

async function readMapTiles(serverDir: string, otb: OtbFile) {
  const path = join(serverDir, 'world/world.otbm');
  if (!existsSync(path)) return [];
  const map = parseOtbm(new Uint8Array(await readFile(path)).buffer, { subTypeItemIds: subTypeServerIds(otb) });
  return map.tiles.map(({ position, items }) => ({
    ...position, clientIds: items.flatMap(({ id }) => otb.serverToClient.get(id) ?? []),
  }));
}
