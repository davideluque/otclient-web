/** Messages recorded on the Canary server (docs/ardora/messages of otserver-canary), with invented names. */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveProtocolProfile } from '../../../lib/net/createProtocol';
import type { GameProtocol } from '../../../lib/net/common/types';
import { InputPacket } from '../../../lib/net/common/InputPacket';
import { resetItemWireFlags, setItemWireFlags } from '../../../lib/net/common/itemFlags';
import { PacketDispatcher } from '../../../lib/net/common/PacketDispatcher';
import { makeDat } from '../fixtures';

const folder = join(import.meta.dirname, 'messages');
interface Message { bytes: string; fields: Record<string, unknown> }
const load = (name: string): Message => JSON.parse(readFileSync(join(folder, name + '.json'), 'utf8')) as Message;
const bytesOf = (message: Message): number[] => message.bytes.split(' ').map(b => parseInt(b, 16));
const reader = (bytes: number[]) => new InputPacket(new Uint8Array(bytes).buffer);

type Look = Partial<Record<'look_type' | 'head' | 'body' | 'legs' | 'feet' | 'addons' | 'look_item', number>>;
/** The fields of a file as this client names them. */
const outfit = (o: Look) => ({
  lookType: o.look_type, head: o.head ?? 0, body: o.body ?? 0, legs: o.legs ?? 0, feet: o.feet ?? 0, addons: o.addons ?? 0,
  mount: 0, ...(o.look_item && { lookTypeEx: o.look_item }),
});

/* eslint-disable @typescript-eslint/no-explicit-any -- the files are described by their own fields */
const cases: Record<string, { read: (protocol: GameProtocol, p: InputPacket) => unknown; expected: (f: any) => unknown }> = {
  'stats': {
    read: (protocol, p) => protocol.player.parseStats(p),
    expected: f => ({
      health: f.health, maxHealth: f.max_health, capacity: Math.floor(f.capacity_x100 / 100), experience: f.experience,
      level: f.level, levelPercent: f.level_percent, mana: f.mana, maxMana: f.max_mana,
      magicLevel: f.magic_level, magicLevelPercent: f.magic_percent, soul: f.soul,
    }),
  },
  'creature-appears': {
    read: (protocol, p) => ({ pos: p.getPosition(), ...protocol.map.parseTileAdd(p) }),
    expected: f => ({
      pos: f.pos, stackPos: f.stack_pos,
      thing: { kind: 'creature', creature: {
        id: f.id, name: f.name, health: f.health_percent, direction: f.facing, outfit: outfit(f.outfit),
        lightLevel: f.light_level, lightColor: f.light_color, speed: f.speed, skull: undefined, shield: undefined,
        walkthrough: f.blocks_path === 0, guildmate: [1, 4].includes(f.guild_emblem),
      } },
    }),
  },
  'creature-outfit': {
    read: (protocol, p) => protocol.creature.parseOutfit(p),
    expected: f => ({ type: 'outfit', creatureId: f.id, ...outfit(f.outfit) }),
  },
  'creature-looks-like-an-item': {
    read: (protocol, p) => protocol.creature.parseOutfit(p),
    expected: f => ({ type: 'outfit', creatureId: f.id, ...outfit(f.outfit) }),
  },
  'creature-speed': {
    read: (protocol, p) => protocol.creature.parseSpeed(p),
    expected: f => expect.objectContaining({ creatureId: f.id, speed: f.speed }),
  },
  'outfit-window': {
    read: (protocol, p) => protocol.outfits.parseWindow(p),
    expected: f => ({
      canApply: true, current: outfit(f.now),
      choices: f.choices.map((c: any) => ({ lookType: c.look_type, name: c.name, addons: c.addons })),
    }),
  },
  'shop-money': {
    read: (protocol, p) => protocol.shop!.parseGoods(p),
    expected: f => ({ money: f.money, items: f.goods }),
  },
  'text-window': {
    read: (protocol, p) => protocol.textWindows.parseTextWindow(p),
    expected: f => ({ windowId: f.window, itemId: f.item, maxLength: f.longest, text: f.text, writer: f.writer }),
  },
  'choice-window': {
    read: (protocol, p) => protocol.choiceWindows!.parse(p),
    expected: f => ({
      windowId: f.window, title: f.title, text: f.text, buttons: f.buttons, choices: f.choices,
      escapeButton: f.escape_button, enterButton: f.enter_button,
    }),
  },
};
/* eslint-enable @typescript-eslint/no-explicit-any */

beforeAll(() => setItemWireFlags(makeDat()));
afterAll(() => resetItemWireFlags());

it('every recorded message has a check here', () => {
  expect(readdirSync(folder).map(name => name.replace('.json', '')).sort()).toEqual(Object.keys(cases).sort());
});

describe.each(Object.entries(cases))('%s', (name, { read, expected }) => {
  const message = load(name);
  const bytes = bytesOf(message);
  const protocol = resolveProtocolProfile('860-canary').createGameProtocol();
  /** What is left over after reading, or null when the message ended too early. */
  const left = (body: number[]): number | null => {
    const p = reader(body);
    try { read(protocol, p); } catch { return null; }
    return p.bytesLeft;
  };

  it('gives the values in its file and ends at its last byte', () => {
    const p = reader(bytes.slice(1));
    expect(read(protocol, p)).toEqual(expected(message.fields));
    expect(p.bytesLeft).toBe(0);
  });
  it('notices one byte more or less', () => {
    expect(left(bytes.slice(1, -1))).toBeNull();
    expect(left([...bytes.slice(1), 0])).toBe(1);
  });
  it('is read past to its last byte while nothing listens', () => {
    const dispatcher = new PacketDispatcher();
    protocol.registerWireSkips(dispatcher);
    // The ping after it is only reached when the message ends where it should.
    let pings = 0;
    dispatcher.on(protocol.serverOpcodes.Ping, () => { pings++; });
    const known = ['creature-appears', 'creature-outfit', 'creature-looks-like-an-item', 'creature-speed'];
    if (known.includes(name)) return; // The world reads these.
    dispatcher.dispatch(reader([...bytes, protocol.serverOpcodes.Ping]));
    expect(pings).toBe(1);
  });
});
