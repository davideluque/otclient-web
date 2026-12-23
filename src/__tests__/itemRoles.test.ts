import { afterEach, describe, expect, it, vi } from 'vitest';
import { writeDat } from '../../scripts/lib/assetWriter';
import { extractRoles, parseItemsXml, toRanges } from '../../scripts/lib/serverRoles';
import { tryAutoloadFiles } from '../lib/assetAutoload';
import { defaultPrepareWireData } from '../lib/jamera/assetPipeline';
import { parseItemKnowledge } from '../lib/jamera/itemKnowledge';
import { OtbFlags, OtbGroups, type OtbFile, type OtbItem } from '../lib/otb';

const { BlockSolid, Moveable, Pickupable, Readable, Useable } = OtbFlags;

// Client ids are the server ids plus 1000, so a missed translation shows.
function otb(items: Array<[id: number, flags: number, group?: number]>): OtbFile {
  const list = items.map(([id, flags, group = 0]): OtbItem => ({ serverId: id, clientId: id + 1000, flags, group }));
  return { items: list, serverToClient: new Map(list.map((i) => [i.serverId, i.clientId])) } as unknown as OtbFile;
}

const SERVER = {
  itemsXml: `<items>
    <!-- <item id="100" name="commented out" /> -->
    <item fromid="100" toid="101" name="stone stairs"><attribute key="floorChange" value="north" /></item>
    <item id="102" name="ramp"><attribute key="floorchange" value="down" /></item>
    <item id="110" name="wooden door"><attribute key="type" value="door" /></item>
    <item id="111" name="wooden door"><attribute key="type" value="door" /></item>
    <item id="120" name="sign"><attribute key="allowDistRead" value="1" /></item>
    <item id="121" name="book"><attribute key="writeable" value="0" /></item>
    <item id="130" article="a" name="ham &amp; eggs"/>
    <item id="131" name="bad egg" />
    <item id="140" name="field"><attribute key="field" value="fire"><attribute key="type" value="door" /></attribute></item>
    <item id="150" name="chest" />
  </items>`,
  scripts: [
    { path: 'lib/core/doors.lua', text: `KeyDoorTable = {\n{ lockedDoor = 112, closedDoor = 110, openDoor = 111 },\n}
CustomDoorTable = {}\nQuestDoorTable = {}\nLevelDoorTable = {}\nLAMP_ID = 164` },
    { path: 'scripts/actions/food.lua', text: `local action = Action()
local foods = { [130] = {5, "Munch."}, -- [131] = {1, "no"}\n}
function action.onUse(player, item) player:feed(foods[item.itemid][1]) end
action:id(130, 131)\naction:register()` },
    { path: 'scripts/actions/up.lua', text: `local up = Action()\nfunction up.onUse() pos:moveUpstairs() end\nup:id(103)` },
    { path: 'scripts/actions/misc.lua', text: `local a = Action()\nlocal b = MoveEvent()
local swap = { [160] = 161, [161] = 160 }\nfor id, _ in pairs(swap) do a:id(id) end
local list = { 162, 163 }\nfor _, id in ipairs(list) do a:id(id) end
for i = 170, 171 do a:id(i) end\na:id(LAMP_ID)\na:id(Quest.portal)\nb:id(180)
local tools = { { ids = {165, 166} } }\nfor _, tool in ipairs(tools) do a:id(table.unpack(tool.ids)) end` },
    { path: 'scripts/actions/#off.lua', text: 'local a = Action()\na:id(180)' },
  ],
};
const OTB = otb([
  [100, 0], [101, 0], [102, 0], [103, 0], [110, BlockSolid], [111, 0], [112, BlockSolid], [120, BlockSolid],
  [121, Readable | Pickupable | Moveable], [130, Pickupable | Moveable], [131, Pickupable | Moveable], [140, 0],
  [150, 0, OtbGroups.Container], [160, BlockSolid], [161, 0], [162, 0], [163, 0], [164, 0], [165, 0], [166, 0],
  [170, 0], [171, 0], [180, 0], [190, Useable | Pickupable], [191, Useable],
]);

describe('extractRoles', () => {
  const { json, unresolved } = extractRoles(SERVER, OTB);
  const data = parseItemKnowledge(JSON.stringify(json));
  const sorted = (ids: Iterable<number>) => [...ids].sort((a, b) => a - b);

  it('reads floor changes and ladders', () => {
    expect(sorted(data.floorChangeIds)).toEqual([1100, 1101, 1102]);
    expect([...data.walkOnTransitions]).toEqual([[1103, 'ladder'], [1100, 'stairs'], [1101, 'stairs']]);
  });

  it('reads doors from items.xml and the door tables, closed ones being useable', () => {
    expect(sorted(data.sceneryIds)).toEqual([1110, 1111, 1112]);
    expect(sorted(data.objectRoles!.closedDoors)).toEqual([1110, 1112]);
  });

  it('counts only registered ids with a food entry as food', () => {
    expect(sorted(data.objectRoles!.food)).toEqual([1130]);
  });

  it('lets items.xml override the readable flags', () => {
    expect(sorted(data.objectRoles!.distRead)).toEqual([1120]);
    expect(data.objectRoles!.useRead.size).toBe(0);
  });

  it('splits scripted objects into blocking and walkable ones', () => {
    expect(sorted(data.useableIds)).toEqual([1103, 1110, 1112, 1150, 1160, 1191]);
    expect(sorted(data.objectRoles!.scripted)).toEqual([1103, 1161, 1162, 1163, 1164, 1165, 1166, 1170, 1171]);
  });

  it('names what can be carried or opened, and reports what it could not read', () => {
    expect([...data.itemNames!]).toEqual([[1121, 'book'], [1130, 'ham & eggs'], [1131, 'bad egg'], [1150, 'chest']]);
    expect(unresolved).toEqual(['scripts/actions/misc.lua: a:id(Quest.portal)']);
  });
});

describe('several actions in one file', () => {
  const extract = (text: string) => {
    const ids = [130, 131, 132, 133].map((id): [number, number] => [id, 0]);
    const doors = SERVER.scripts[0];
    const { json, unresolved } = extractRoles({ itemsXml: '', scripts: [doors, { path: 'scripts/a.lua', text }] }, otb(ids));
    return { food: json.food, ladders: json.ladders, unresolved };
  };

  it('gives each action only what its own functions do', () => {
    expect(extract(`local eat = Action()
      local tools = { [131] = 1 }
      local foods = { [130] = {5, "the end"}, [133] = {1, "Yum."} }
      function eat.onUse(player, item) if foods[item.itemid] then for i = 1, 2 do player:feed(1) end end end
      eat:id(130, 131)
      local up = Action()
      up.onUse = function(player) repeat until true pos:moveUpstairs() end
      up:id(132)`)).toEqual({ food: [1130], ladders: [1132], unresolved: [] });
  });

  it('keeps apart actions that reuse one variable', () => {
    expect(extract(`local a = Action()\nfunction a.onUse(p) p:feed(1) end\na:id(130)\na:register()
      a = Action()\nfunction a.onUse(p) end\na:id(131)\na:register()`)).toEqual({ food: [1130], ladders: [], unresolved: [] });
  });

  it('reads each id from the loop around it, not from an earlier one', () => {
    expect(extract(`local list = { 132, 133 }
      local a = Action()\nfunction a.onUse(p) p:feed(1) end\nfor id = 130, 131 do a:id(id) end
      local b = Action()\nfunction b.onUse() pos:moveUpstairs() end\nfor _, id in ipairs(list) do b:id(id) end`))
      .toEqual({ food: [1130, 1131], ladders: [1132, 1133], unresolved: [] });
  });

  it('takes the values of a table, never its keys, and reports values that are no plain numbers', () => {
    const loop = (table: string) => extract(`local LIST = ${table}
      local a = Action()\nfunction a.onUse() pos:moveUpstairs() end\nfor _, id in pairs(LIST) do a:id(id) end`);
    const inline = (table: string) => extract(`local a = Action()
      function a.onUse() pos:moveUpstairs() end\nfor _, id in pairs(${table}) do a:id(id) end`);
    for (const read of [loop, inline]) {
      expect(read('{[130] = 131}')).toMatchObject({ ladders: [1131], unresolved: [] });
      expect(read('{ 130, 132, }')).toMatchObject({ ladders: [1130, 1132], unresolved: [] });
      expect(read('{ 130, BASE + 131, [132] = "133", {133} }')).toMatchObject({
        ladders: [1130], unresolved: ['scripts/a.lua: a:id(id), where id is BASE + 131, "133", {133}'],
      });
    }
    expect(extract(`local a = Action()\nfunction a.onUse() pos:moveUpstairs() end
      for id in pairs({[130] = 131}) do a:id(id) end`)).toMatchObject({ ladders: [1130], unresolved: [] });
  });

  it('takes constants that are plain numbers, and reports computed ones', () => {
    const up = (value: string) => extract(`local ID = ${value}
      local a = Action()\nfunction a.onUse() pos:moveUpstairs() end\na:id(ID)`);
    expect(up('130 -- the ladder')).toMatchObject({ ladders: [1130], unresolved: [] });
    for (const value of ['130 + 1', '130\n + 1', '130 - 1', 'BASE', '130.5']) {
      expect(up(value)).toMatchObject({ ladders: [], unresolved: ['scripts/a.lua: a:id(ID)'] });
    }
  });

  it('reports a shared helper instead of guessing', () => {
    expect(extract(`local function climb(pos) pos:moveUpstairs() end
      local a = Action()\nfunction a.onUse() climb(x) end\na:id(130)
      local b = Action()\nfunction b.onUse() end\nb:id(131)`))
      .toEqual({ food: [], ladders: [], unresolved: ['scripts/a.lua: which action calls :moveUpstairs()'] });
  });

  it('follows a helper when there is only one action, and ignores other events', () => {
    expect(extract(`local function climb(pos) pos:moveUpstairs() end
      local a = Action()\nfunction a.onUse() climb(x) end\na:id(130)`).ladders).toEqual([1130]);
    expect(extract(`local a = Action()\nfunction a.onUse() end\na:id(130)
      local step = MoveEvent()\nfunction step.onStepIn(p) p:feed(1) end`)).toEqual({ food: [], ladders: [], unresolved: [] });
  });
});

it('ignores nested items.xml attributes', () => {
  expect(parseItemsXml(SERVER.itemsXml).get(140)!.attributes).toEqual([['field', 'fire']]);
});

it('packs runs of ids', () => {
  expect(toRanges([5, 1, 2, 3, 9, 10, 5])).toEqual([[1, 3], 5, 9, 10]);
});

describe('parseItemKnowledge', () => {
  it.each(['', 'null', '{"format":"other"}', '{"format":"otc-web-items-1"}',
    '{"format":"otc-web-items-1","floorChange":[[9,1]]}'])('rejects %j', (text) => {
    expect(() => parseItemKnowledge(text)).toThrow(/Item roles/);
  });
});

describe('860 wire data', () => {
  const bytes: number[] = [0, 0, 0, 0, 0xfe, 0, 0, 0, 0, 0, 1, 140, 0, ...new Array<number>(140).fill(0)];
  // Server id 1385 is a staircase in 7.6 only; 200 is a container, 201 a lever, 202 a rope.
  for (const [id, group, flags] of [[1385, 0, 0], [200, 2, 0], [201, 0, Useable], [202, 0, Useable | Pickupable | Moveable]]) {
    bytes.push(0xfe, group, flags, 0, 0, 0, 0x10, 2, 0, id & 255, id >> 8, 0x11, 2, 0, id & 255, id >> 8, 0xff);
  }
  const files = {
    dat: writeDat({ items: [{ groups: [{ spriteIds: [0] }] }] }).buffer, spr: new ArrayBuffer(0),
    otb: new Uint8Array([...bytes, 0xff]).buffer,
  };

  it('uses the roles file when there is one', () => {
    const roles = JSON.stringify(extractRoles(SERVER, OTB).json);
    expect(defaultPrepareWireData(files, roles, 860).floorChangeIds.has(1102)).toBe(true);
  });

  it.each([undefined, 'broken'])('falls back to plain OTB flags with roles %j', (roles) => {
    const data = defaultPrepareWireData(files, roles, 860);
    expect(data.walkOnTransitions.size + data.floorChangeIds.size + data.objectRoles!.food.size).toBe(0);
    expect([...data.useableIds]).toEqual([200, 201]);
    expect([...data.moveableIds]).toEqual([202]);
  });

  it('keeps the 7.6 id lists for 7.6, whatever the manifest offers', () => {
    expect([...defaultPrepareWireData(files, '{}', 760).walkOnTransitions]).toEqual([[1385, 'stairs']]);
  });
});

describe('loading the roles file', () => {
  afterEach(() => vi.unstubAllGlobals());
  const load = async (rolesStatus: number) => {
    vi.stubGlobal('fetch', async (url: string) => url.endsWith('manifest.json')
      ? new Response('{"files":{"dat":"a.dat","roles":"roles.json"}}')
      : new Response(url.endsWith('roles.json') ? 'the roles' : 'x', { status: url.endsWith('roles.json') ? rolesStatus : 200 }));
    const startApp = vi.fn(async (files: { dat: ArrayBuffer }, roles?: string) => { void files; void roles; });
    expect(await tryAutoloadFiles(['dat'], { onStatus: () => {}, addFileToList: () => {}, startApp }, 'assets/860')).toBe(true);
    return startApp.mock.calls[0][1];
  };
  it('passes it on, and starts without it when it is missing', async () => {
    expect(await load(200)).toBe('the roles');
    expect(await load(404)).toBeUndefined();
  });
});
