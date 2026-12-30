// Small, original 7.6 assets for the mock server's grass (102) and outfit (128).
// The occlusion fixture also uses three flat-colour items.
function u16(value) {
  return [value & 0xff, value >>> 8];
}

function u32(value) {
  return [...u16(value & 0xffff), ...u16(value >>> 16)];
}

function thing(sprite, attrs = [], animated = false) {
  // Attr terminator, 1x1 tile, one layer, one pattern per axis, one phase.
  return [...attrs, 0xff, 1, 1, 1, 1, 1, 1, animated ? 2 : 1, ...u16(sprite), ...(animated ? u16(2) : [])];
}

function dat(stress = false, lamp = false, automap = false, carried = false, coins = []) {
  const last = Math.max(118, ...coins);
  const bytes = [...u32(0), ...u16(last), ...u16(128), ...u16(stress ? 1 : 0), ...u16(0)];
  for (let item = 100; item <= 102; item++) bytes.push(...thing(1, [0, ...u16(item === 102 ? 150 : 100), ...(automap ? [28,...u16(51)] : [])], stress && item === 102));
  // 64×64 item (four sprite pieces), an always-on-top item and a roof.
  bytes.push(0xff, 2, 2, 64, 1, 1, 1, 1, 1, ...[3, 3, 3, 3].flatMap(u16));
  bytes.push(...thing(4, lamp ? [3, 21, ...u16(7), ...u16(206)] : [3]), ...thing(5, [0, ...u16(100)]));
  bytes.push(...thing(2, [4,16]), ...thing(1, carried ? [7,16] : [16])); // 106: bag (DAT Container), 107: food.
  // Closed/open door, force-use ladder, lever before/after, and a loose item.
  bytes.push(...thing(3,[3,6]), ...thing(1), ...thing(5,[2,6,29,...u16(1100)]),
    ...thing(4,[29,...u16(1103)]), ...thing(2), ...thing(3, carried ? [16,32,...u16(6)] : [16]));
  bytes.push(...thing(1,[5,16])); // 114: stackable loot.
  // 115: standing sign (LensHelp 1111), 116: empty blueberry bush, 117: blueberries.
  bytes.push(...thing(4,[2,12,13,29,...u16(1111)]), ...thing(1,[2,12,13]), ...thing(5,[5,16]));
  bytes.push(...thing(3,[4,26])); // 118: corpse.
  for (let id = 119; id <= last; id++) bytes.push(...thing(coins.includes(id) ? coins.indexOf(id) + 2 : 0));
  for (let outfit = 1; outfit <= 128; outfit++) bytes.push(...thing(2));
  if (stress) bytes.push(...thing(2, [], true));
  return Buffer.from(bytes);
}

function sprite(red, green, blue) {
  const pixels = Buffer.alloc(32 * 32 * 3, Buffer.from([red, green, blue]));
  const runs = [...u16(0), ...u16(32 * 32), ...pixels];
  return Buffer.from([0xff, 0, 0xff, ...u16(runs.length), ...runs]);
}

function spr() {
  const sprites = [[40, 95, 50], [200, 125, 50], [180, 40, 60], [30, 100, 210], [160, 65, 160]]
    .map(rgb => sprite(...rgb));
  let offset = 6 + sprites.length * 4;
  const offsets = sprites.flatMap(image => {
    const address = u32(offset);
    offset += image.length;
    return address;
  });
  return Buffer.concat([Buffer.from([...u32(0), ...u16(sprites.length), ...offsets]), ...sprites]);
}

function otb(pilesMove = false) {
  const start = 0xfe;
  const end = 0xff;
  const version = [...u32(3), ...u32(760), ...u32(0), ...Buffer.alloc(128)];
  const root = [0, ...u32(0), 1, ...u16(version.length), ...version];
  const ground = [1, ...u32(0), 0x10, ...u16(2), ...u16(102), 0x11, ...u16(2), ...u16(102)];
  const loose = [0, ...u32(1 << 6), 0x10, ...u16(2), ...u16(113), 0x11, ...u16(2), ...u16(113)];
  const pile = [0, ...u32(1 << 6 | 1 << 7), 0x10, ...u16(2), ...u16(2148), 0x11, ...u16(2), ...u16(114)];
  const door = [13, ...u32(1), 0x10, ...u16(2), ...u16(1210), 0x11, ...u16(2), ...u16(108)];
  const openDoor = [13, ...u32(0), 0x10, ...u16(2), ...u16(1211), 0x11, ...u16(2), ...u16(109)];
  const ladder = [0, ...u32(0), 0x10, ...u16(2), ...u16(1386), 0x11, ...u16(2), ...u16(110)];
  // Jamera server ids, so the client's sign, bush and food knowledge applies.
  const sign = [0, ...u32(1 | 1 << 20), 0x10, ...u16(2), ...u16(1429), 0x11, ...u16(2), ...u16(115)];
  const bush = [0, ...u32(1), 0x10, ...u16(2), ...u16(2786), 0x11, ...u16(2), ...u16(116)];
  const berries = [0, ...u32(1 << 5 | 1 << 6 | 1 << 7), 0x10, ...u16(2), ...u16(2677), 0x11, ...u16(2), ...u16(117)];
  return Buffer.from([...u32(0), start, ...root, start, ...ground, end, start, ...loose, end,
    start, ...door, end, start, ...openDoor, end, start, ...ladder, end, start, ...sign, end, start, ...bush, end, start, ...berries, end,
    ...(pilesMove ? [start, ...pile, end] : []), end]);
}

export const mockAssets = { 'Tibia.dat': dat(), 'Tibia.spr': spr(), 'items.otb': otb() };

// The pile, 114, can be moved on the floor too.
export const dragAssets = { ...mockAssets, 'items.otb': otb(true) };

export const stressAssets = { ...mockAssets, 'Tibia.dat': dat(true) };

// The always-on-top object in the occlusion scene doubles as a warm lamp.
export const nightAssets = { ...mockAssets, 'Tibia.dat': dat(false, true) };

// For the menu of a carried item: 113 is worn in the left hand (Cloth), 107 needs a target (MultiUse) like a potion.
// The roles file gives 107 its name: that is how the client knows that it is good for whoever drinks it.
const roles = { format: 'otc-web-items-1', names: { 107: 'health potion' } };
for (const field of ['floorChange', 'stairs', 'ladders', 'doors', 'closedDoors', 'food', 'scripted', 'distRead', 'useRead', 'useable', 'moveable']) roles[field] = [];
export const carriedAssets = { ...mockAssets, 'Tibia.dat': dat(false, false, false, true), 'roles.json': JSON.stringify(roles),
  'manifest.json': JSON.stringify({ files: { dat: 'Tibia.dat', spr: 'Tibia.spr', otb: 'items.otb', roles: 'roles.json' } }) };

export function lootAssets() {
  const names = { 3031: 'gold coin', 3035: 'platinum coin', 3043: 'crystal coin' };
  return { ...carriedAssets, 'Tibia.dat': dat(false, false, false, true, Object.keys(names).map(Number)),
    'roles.json': JSON.stringify({ ...roles, names: { ...roles.names, ...names } }) };
}

export const automapAssets = { ...mockAssets, 'Tibia.dat': dat(false,false,true) };
