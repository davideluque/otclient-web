// Draws the town behind the login (src/lib/jamera/loginSceneFile.ts) from the
// converted game files and the server's map. The output is as private as they are.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { DatAttr, parseThings, type ThingType } from '../../src/lib/dat';
import { itemPattern } from '../../src/lib/itemPattern';
import { LOGIN_SCENE, orderAt, type Cut, type LoginPerson, type LoginProp, type LoginSceneFile } from '../../src/lib/jamera/loginSceneFile';
import { subTypeServerIds } from '../../src/lib/otb';
import { parseOtbm } from '../../src/lib/otbm';
import { MAX_ELEVATION, readPixelDisplacement, spriteIndex } from '../../src/lib/tileRenderer';
import { paintPose, planPose, walkStepCount, type CreatureLook } from '../../src/lib/webAssets/creaturePoses';
import { readOtb } from './serverFiles';
import { contentHash, encodePng, type WebAssetManifest } from './webAssets';

const CELL = 32;
const PER_SHEET = 256, SHEET_SIDE = 512;
const GROUND_FLOOR = 7;
/** Around the scene, for pictures and lamps that reach into it. */
const MARGIN = 8;
/** People stay in front of or behind things this many tiles from their way. */
const NEAR_WAY = 2;
const LIGHT_SCALE = 4;
const NIGHT = [67, 76, 114];
const LAMP_POWER = .8;
/** How a lamp's light fades from its middle to its rim. */
const FADE = [[0, 1], [.1, 1], [.3, .7], [.5, .36], [.7, .14], [1, 0]];
const ATLAS_SIDE = 1024;
/** The feet of a standing player, from the top of the tile. */
const FEET = 24;

export interface Walker {
  look: CreatureLook;
  /** Corners of the way in map tiles, joined by straight lines. */
  way: [number, number][];
  /** Of someone who stays: 0 north, 1 east, 2 south, 3 west. */
  face?: number;
  stepMs: number; restMs: number; startMs: number;
}
export interface ScenePlan {
  /** The part of the map in tiles, on the ground floor. */
  x: number; y: number; width: number; height: number;
  view: LoginSceneFile['view'];
  walkers: Walker[];
  /** The tile where the selected character stands. */
  stage: [number, number];
}

class Picture {
  readonly data: Uint8Array;
  readonly width: number;
  readonly height: number;
  constructor(width: number, height: number) { this.width = width; this.height = height; this.data = new Uint8Array(width * height * 4); }
  draw(from: Uint8Array, width: number, height: number, left: number, top: number): void {
    for (let y = Math.max(0, -top); y < height && top + y < this.height; y++) {
      for (let x = Math.max(0, -left); x < width && left + x < this.width; x++) {
        const s = (y * width + x) * 4, alpha = from[s + 3];
        if (!alpha) continue;
        const d = ((top + y) * this.width + left + x) * 4, behind = this.data[d + 3] * (255 - alpha) / 255, all = alpha + behind;
        for (let c = 0; c < 3; c++) this.data[d + c] = Math.round((from[s + c] * alpha + this.data[d + c] * behind) / all);
        this.data[d + 3] = Math.round(all);
      }
    }
  }
  png(): Promise<Buffer> {
    const line = this.width * 4, rows = new Uint8Array(this.height * (line + 1));
    for (let y = 0; y < this.height; y++) rows.set(this.data.subarray(y * line, (y + 1) * line), y * (line + 1) + 1);
    return encodePng(this.width, this.height, rows);
  }
}

/** The pixels of one of the converter's own sheets: RGBA without row filters (webAssets.ts). */
function decodeSheet(png: Buffer): Uint8Array {
  const parts: Buffer[] = [];
  for (let at = 8; at < png.length;) {
    const length = png.readUInt32BE(at);
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT') parts.push(png.subarray(at + 8, at + 8 + length));
    at += length + 12;
  }
  const rows = inflateSync(Buffer.concat(parts)), line = SHEET_SIDE * 4, out = new Uint8Array(SHEET_SIDE * line);
  if (rows.length !== SHEET_SIDE * (line + 1)) throw new Error('A sprite sheet has another size than the converter writes');
  for (let y = 0; y < SHEET_SIDE; y++) {
    if (rows[y * (line + 1)] !== 0) throw new Error('A sprite sheet was not written by the converter');
    out.set(rows.subarray(y * (line + 1) + 1, (y + 1) * (line + 1)), y * line);
  }
  return out;
}

export async function makeLoginScene(assetDir: string, serverDir: string, plan: ScenePlan, emit: (name: string, bytes: Uint8Array | string) => Promise<void>): Promise<LoginSceneFile> {
  const manifest = JSON.parse(await readFile(join(assetDir, 'manifest.json'), 'utf8')) as WebAssetManifest;
  if (manifest.format !== 'otc-web-1') throw new Error(`${assetDir} is not a converted asset set`);
  const things = parseThings(new Uint8Array(await readFile(join(assetDir, manifest.things))).buffer);
  const items = new Map(things.items.map(thing => [thing.id, thing])), creatures = new Map(things.creatures.map(thing => [thing.id, thing]));
  const otb = await readOtb(join(serverDir, 'items/items.otb'));
  const clientIds = new Map(otb.items.map(item => [item.serverId, item.clientId]));
  const map = parseOtbm(new Uint8Array(await readFile(join(serverDir, 'world/world.otbm'))).buffer, { subTypeItemIds: subTypeServerIds(otb) });
  const place = (x: number, y: number, z: number) => x + ',' + y + ',' + z;
  const tiles = new Map(map.tiles.map(tile => [place(tile.position.x, tile.position.y, tile.position.z), tile.items]));
  const at = (x: number, y: number, z: number) => (tiles.get(place(x, y, z)) ?? []).flatMap(item => {
    const thing = items.get(clientIds.get(item.id) ?? 0);
    return thing ? [{ thing, count: item.count }] : [];
  });

  const sheets = new Map<number, Uint8Array>();
  async function loadSprites(ids: readonly number[]): Promise<void> {
    for (const index of new Set(ids.filter(id => id).map(id => Math.floor((id - 1) / PER_SHEET)))) {
      if (!sheets.has(index)) sheets.set(index, decodeSheet(await readFile(join(assetDir, manifest.sheets.files[index]))));
    }
  }
  function sprite(id: number): Uint8Array {
    const index = id - 1, sheet = sheets.get(Math.floor(index / PER_SHEET))!, out = new Uint8Array(CELL * CELL * 4);
    const left = index % 16 * CELL, top = Math.floor(index % PER_SHEET / 16) * CELL;
    for (let y = 0; y < CELL; y++) out.set(sheet.subarray(((top + y) * SHEET_SIDE + left) * 4, ((top + y) * SHEET_SIDE + left + CELL) * 4), y * CELL * 4);
    return out;
  }
  function itemPicture(thing: ThingType, count: number | undefined, x: number, y: number, phase: number): Picture {
    const group = thing.frameGroup, pattern = itemPattern(thing, count);
    const patternX = pattern === undefined ? x % group.numPatternX : pattern % group.numPatternX;
    const patternY = pattern === undefined ? y % group.numPatternY : Math.floor(pattern / group.numPatternX) % group.numPatternY;
    const out = new Picture(group.width * CELL, group.height * CELL);
    for (let h = group.height - 1; h >= 0; h--) for (let w = group.width - 1; w >= 0; w--) for (let layer = 0; layer < group.layers; layer++) {
      const id = group.spriteIds[spriteIndex(group, phase, patternX, patternY, layer, h, w)];
      if (id) out.draw(sprite(id), CELL, CELL, (group.width - 1 - w) * CELL, (group.height - 1 - h) * CELL);
    }
    return out;
  }

  // Everyone's way, tile by tile, only over ground a player could walk on; the last is the place of the selected character.
  const ways = [...plan.walkers.map(({ way }) => way), [plan.stage]].map(way => {
    const path: [number, number][] = [[...way[0]]];
    for (const [x, y] of way.slice(1)) for (;;) {
      const [px, py] = path[path.length - 1];
      if (px === x && py === y) break;
      if (px !== x && py !== y) throw new Error(`The way to ${x},${y} is not a straight line`);
      path.push([px + Math.sign(x - px), py + Math.sign(y - py)]);
    }
    for (const [x, y] of path) {
      const here = at(x, y, GROUND_FLOOR);
      if (!here.length || here.some(({ thing }) => thing.attrs.has(DatAttr.NotWalkable))) throw new Error(`Nobody can walk at ${x},${y}: is this another map?`);
    }
    return path;
  });
  const nearWay = (x: number, y: number) => ways.some(path => path.some(([px, py]) => Math.max(Math.abs(px - x), Math.abs(py - y)) <= NEAR_WAY));

  // What lies on the map, in drawing order.
  const needed: number[] = [];
  const pieces: { thing: ThingType; count?: number; x: number; y: number; left: number; top: number; order: number; roof: boolean; prop: boolean }[] = [];
  const lamps: { x: number; y: number; reach: number; colour: number[] }[] = [];
  for (let z = GROUND_FLOOR; z >= 0; z--) {
    const up = GROUND_FLOOR - z; // Each floor is drawn one tile further up and left.
    for (let ty = -MARGIN; ty < plan.height + MARGIN; ty++) for (let tx = -MARGIN; tx < plan.width + MARGIN; tx++) {
      const x = plan.x + tx + up, y = plan.y + ty + up;
      let raised = 0;
      const here = at(x, y, z);
      for (const { thing, count } of [...here.filter(item => !item.thing.attrs.has(DatAttr.OnTop)), ...here.filter(item => item.thing.attrs.has(DatAttr.OnTop))]) {
        const group = thing.frameGroup, moved = readPixelDisplacement(thing), onTop = thing.attrs.has(DatAttr.OnTop);
        const lift = onTop ? 0 : raised;
        const tall = group.width > 1 || group.height > 1 || moved.x > 0 || moved.y > 0 || lift > 0 || onTop;
        pieces.push({
          thing, count, x, y, order: orderAt(tx, ty) + (onTop ? .5 : -1), roof: z < GROUND_FLOOR,
          left: (tx - group.width + 1) * CELL - moved.x - lift, top: (ty - group.height + 1) * CELL - moved.y - lift,
          prop: z === GROUND_FLOOR && !thing.attrs.has(DatAttr.Ground) && tall && (nearWay(x, y) || group.animationPhases > 1),
        });
        needed.push(...group.spriteIds);
        const elevation = thing.attrs.get(DatAttr.Elevation);
        if (!onTop && typeof elevation === 'number') raised = Math.min(raised + elevation, MAX_ELEVATION);
        const light = thing.attrs.get(DatAttr.Light) as { intensity: number; color: number } | undefined;
        const covered = Array.from({ length: z }, (_, i) => i + 1).some(higher => at(x + higher, y + higher, z - higher).length > 0);
        if (light && light.intensity >= 2 && !covered) {
          const c = light.color;
          lamps.push({ x: (tx + .5) * CELL, y: (ty + .5) * CELL, reach: Math.min(light.intensity, 7) * CELL / 2, colour: [Math.floor(c / 36) % 6 * 51, Math.floor(c / 6) % 6 * 51, c % 6 * 51] });
        }
      }
    }
  }
  await loadSprites(needed);

  const width = plan.width * CELL, height = plan.height * CELL;
  const ground = new Picture(width, height), roof = new Picture(width, height), atlas = new Picture(ATLAS_SIDE, ATLAS_SIDE);
  let shelfX = 0, shelfY = 0, shelf = 0;
  const cuts = new Map<string, Cut>();
  function store(data: Uint8Array, w: number, h: number): Cut {
    const key = contentHash(data) + w;
    const known = cuts.get(key);
    if (known) return known;
    if (shelfX + w > ATLAS_SIDE) { shelfX = 0; shelfY += shelf; shelf = 0; }
    if (shelfY + h > ATLAS_SIDE) throw new Error('Too many people and things for one picture');
    atlas.draw(data, w, h, shelfX, shelfY);
    const cut: Cut = [shelfX, shelfY];
    shelfX += w;
    shelf = Math.max(shelf, h);
    cuts.set(key, cut);
    return cut;
  }

  const props: LoginProp[] = [];
  for (const piece of pieces) {
    const { thing, count, x, y, left, top } = piece, group = thing.frameGroup, w = group.width * CELL, h = group.height * CELL;
    if (left >= width || top >= height || left + w <= 0 || top + h <= 0) continue;
    // Something drawn later that touches a prop would else end up under it.
    const prop = piece.prop || !piece.roof && !thing.attrs.has(DatAttr.Ground)
      && props.some(p => left < p.x + p.width && p.x < left + w && top < p.y + p.height && p.y < top + h);
    if (!prop) { (piece.roof ? roof : ground).draw(itemPicture(thing, count, x, y, 0).data, w, h, left, top); continue; }
    const frames = Array.from({ length: group.animationPhases }, (_, phase) => store(itemPicture(thing, count, x, y, phase).data, w, h));
    const frameMs = group.animation?.durations[0].min || 500;
    props.push({ x: left, y: top, width: w, height: h, order: piece.order, frames: new Set(frames).size > 1 ? frames : frames.slice(0, 1), frameMs });
  }

  const people: LoginPerson[] = [];
  for (const [i, { look, face = 2, stepMs, restMs, startMs }] of plan.walkers.entries()) {
    const thing = creatures.get(look.lookType);
    if (!thing) throw new Error(`No outfit ${look.lookType}`);
    const steps = Array.from({ length: walkStepCount(thing) + 1 }, (_, step) => step);
    const planned = [0, 1, 2, 3].map(direction => steps.map(step => planPose(look, direction, step, creatures)!));
    await loadSprites(planned.flat().flatMap(pose => pose.sprites)); // The mount's too.
    const { displacement } = planned[0][0];
    const [w, h] = [planned[0][0].width, planned[0][0].height];
    if (planned.flat().some(pose => pose.width !== w || pose.height !== h)) throw new Error(`Outfit ${look.lookType} changes its size while walking`);
    const poses = planned.map(row => row.map(pose => store(paintPose(pose, look, (cells, cw, ch) => {
      const part = new Picture(cw, ch);
      for (const cell of cells) part.draw(sprite(cell.sprite), CELL, CELL, cell.x, cell.y);
      return part.data;
    }), w, h)));
    people.push({ width: w, height: h, dx: -displacement.x, dy: -displacement.y, poses, face, stepMs, restMs, startMs, path: ways[i].map(([x, y]) => [x - plan.x, y - plan.y]) });
  }

  const light = new Picture(width / LIGHT_SCALE, height / LIGHT_SCALE);
  for (let y = 0; y < light.height; y++) for (let x = 0; x < light.width; x++) {
    const colour = [...NIGHT];
    for (const lamp of lamps) {
      const away = Math.hypot((x + .5) * LIGHT_SCALE - lamp.x, (y + .5) * LIGHT_SCALE - lamp.y) / lamp.reach;
      if (away >= 1) continue;
      const i = FADE.findIndex(([r]) => away <= r) || 1, [r0, a] = FADE[i - 1], [r1, b] = FADE[i];
      const power = (a + (b - a) * (away - r0) / (r1 - r0)) * LAMP_POWER;
      for (let c = 0; c < 3; c++) colour[c] += lamp.colour[c] * power;
    }
    light.data.set([...colour.map(c => Math.min(255, Math.round(c))), 255], (y * light.width + x) * 4);
  }

  const save = async (name: string, picture: Picture): Promise<string> => {
    const png = await picture.png(), file = `login-scene-${name}-${contentHash(png)}.png`;
    await emit(file, png);
    return file;
  };
  const scene: LoginSceneFile = {
    format: 'otc-web-login-1', width, height, view: plan.view,
    ground: await save('ground', ground), roof: await save('roof', roof), light: await save('light', light), sprites: await save('sprites', atlas),
    props, people, stage: { x: (plan.stage[0] - plan.x) * CELL, y: (plan.stage[1] - plan.y) * CELL + FEET, order: orderAt(plan.stage[0] - plan.x, plan.stage[1] - plan.y) },
  };
  await emit(LOGIN_SCENE, JSON.stringify(scene)); // Last: it never names a file that is not there.
  return scene;
}
