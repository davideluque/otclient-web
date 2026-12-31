/**
 * Minimal mock of the jamera 7.6 server, for end-to-end testing the full
 * client stack (WS proxy → framing → login flow → wire parsing →
 * renderer) without the dockerized server. Speaks just enough verified
 * 7.6 wire format (layouts mirror protocol76.cpp) to:
 *
 *  - answer a login request with MOTD + a one-character list
 *  - answer a game login with SelfAppear + an 18×14 grass map +
 *    player stats + a welcome text message
 *  - answer move packets (0x65–0x68) with the matching map row/column
 *    so server-confirmed walking works
 *  - echo say packets (0x96) back as creature speech (0xAA)
 *
 * Run: npx tsx proxy/mockOtServer.ts   (login :7171, game :7172 — the
 * same ports proxy/server.ts forwards to by default)
 *
 * MOCK_PROTOCOL=860 serves the Tibia 8.60 wire format instead (RSA login,
 * XTEA + Adler-32 frames, game-login challenge) on the same world; see
 * mock860.ts.
 */

import * as net from 'node:net';
import { createMockWalker, type MockDirection } from './mockWalkPacing';
import {
  FrameWriter, GROUND_ID, PLAYER_ID, PLAYER_SPEED, SPAWN, directions, groundAt, lanes, moveOpcodes, stress, writeMapArea,
  writeStepSlices, writeCreature76,
} from './mockWorld';
import { mockBags } from './mockBags';
import { startMock860 } from './mock860';

const routeDirections = ['east','northeast','north','northwest','west','southwest','south','southeast'] as const;

/** Channel list the mock offers (jamera enums.h ids and chat.cpp names). */
const MOCK_CHANNELS: ReadonlyArray<readonly [number, string]> = [
  [4, 'Game-Chat'], [5, 'Trade'], [6, 'RL-Chat'], [7, 'Help'],
];

const LOGIN_PORT = parseInt(process.env['OT_LOGIN_PORT'] ?? '7171', 10);
const GAME_PORT = parseInt(process.env['OT_GAME_PORT'] ?? '7172', 10);

// --- Login server -----------------------------------------------------

const refusedLoginAttempts = new Map<number, number>();
const refuseGame = new Set<number>();
const queueReconnect = new Set<number>();
/** Characters that stay in the game without a connection, with their bags. */
const stayed = new Map<number, ReturnType<typeof mockBags>>();
const loginServer = net.createServer({ noDelay: true }, (socket) => {
  socket.once('data', (request: Buffer) => {
    const account = request.length >= 23 ? request.readUInt32LE(19) : 0;
    const remaining = refusedLoginAttempts.get(account) ?? 0;
    if (remaining > 0 || account === 58401) {
      if (remaining === 1) refusedLoginAttempts.delete(account);
      else if (remaining > 1) refusedLoginAttempts.set(account, remaining - 1);
      socket.end(new FrameWriter().u8(0x0a).str('Mock login refused.').frame());
      return;
    }
    const w = new FrameWriter();
    w.u8(0x14).str('1\nWelcome to the mock server.');
    w.u8(0x64);
    const names = account === 46811 ? ['First character', 'Trinity'] : ['Trinity'];
    w.u8(names.length);
    for (const name of names) {
      w.str(name).str('Mock').u8(127).u8(0).u8(0).u8(1).u16(GAME_PORT);
    }
    w.u16(30); // premium days
    socket.write(w.frame());
  });
  socket.on('error', () => socket.destroy());
});

// --- Game server ------------------------------------------------------

// Two reserved synthetic accounts exercise game admission independently of other sessions.
const queuedAccounts = new Set<number>();

/** Game logins for this account are refused before entering the world. */
const REFUSED_ACCOUNT = 49001;

const gameServer = net.createServer({ noDelay: true }, (socket) => {
  const player = { ...SPAWN };
  let strip = process.env.MOCK_GROUND_STRIP === '1';
  let entered = false;
  let account = 0;
  let simulateTargetLoss = false;
  let buffered = Buffer.alloc(0);

  const send = (w: FrameWriter): void => { socket.write(w.frame()); };

  function enterGame(): void {
    entered = true;
    const w = new FrameWriter();
    w.u8(0x0a).u32(PLAYER_ID).u16(0x0032).u8(0x00); // SelfAppear
    w.u8(0x64).pos(player.x, player.y, player.z);
    writeMapArea(w, 18, 14, player.z, player.x - 8, strip);
    if (stress) animateStressScene();
    // Stats (0xA0): hp, maxhp, cap, exp, level, level%, mana, maxmana,
    // mlevel, mlevel%, soul.
    w.u8(0xa0).u16(150).u16(185).u16(400).u32(4200).u16(8).u8(50)
      .u16(35).u16(90).u8(2).u8(20).u8(100);
    w.u8(0xb4).u8(0x11).str('Welcome to the mock server.');
    send(w);
    const before = stayed.get(account);
    if (before) {
      stayed.delete(account);
      bags = before;
      bags.again(send);
    }
  }

  function animateStressScene() {
    let offset = 0;
    let tick = 0;
    const timer = setInterval(() => {
      const w = new FrameWriter();
      const next = 1 - offset;
      w.u8(0xaa).str('Training rat').u8(1).pos(SPAWN.x, SPAWN.y, SPAWN.z).str('Stress tick ' + ++tick);
      for (const lane of lanes) {
        const x = SPAWN.x - 8 + lane.col, y = SPAWN.y - 6 + lane.row;
        w.u8(0x6d).pos(x, y + offset, SPAWN.z).u8(1).pos(x, y + next, SPAWN.z);
      }
      w.u8(0x83).pos(SPAWN.x + next, SPAWN.y, SPAWN.z).u8(1);
      offset = next;
      send(w);
    }, 400);
    socket.once('close', () => clearInterval(timer));
  }

  let recordedSteps: Array<{ x: number; y: number; at: number; ms?: number }> | undefined;
  function executeMove(direction: MockDirection, at: number): void {
    const [dx, dy] = directions[direction];
    const oldX = player.x;
    player.x += dx;
    player.y += dy;
    const w = new FrameWriter();
    if (account === 50602 && direction === 'east' && player.x === SPAWN.x + 1) {
      // Reserved music account: the first east step descends into a cave.
      player.z = 8;
      w.u8(0x64).pos(player.x, player.y, player.z);
      writeMapArea(w, 18, 14, player.z, player.x - 8, strip);
      send(w);
      return;
    }
    // The new edge slices: a row for north/south, a column for east/west.
    writeStepSlices(w, oldX, player.x, dx, dy,
      (out, width, height, left) => writeMapArea(out, width, height, player.z, left, strip));
    if (recordedSteps && recordedSteps.length < 16) recordedSteps.push({ x: player.x, y: player.y, at: Math.round(at) });
    send(w);
  }

  let speed = PLAYER_SPEED;
  const walker = createMockWalker(executeMove, () => {
    if (process.env.MOCK_INSTANT_STEPS === '1') return 0;
    const id = groundAt(player.x, strip);
    const groundSpeed = id === 100 || id === 101 || id === 105 ? 100 : 150;
    return Math.floor(1000 * groundSpeed / speed);
  }, {
    preciseDeadlines: process.env.MOCK_PRECISE_WALK_DEADLINES === '1',
    // The step just recorded is the one this duration was charged for.
    onCharged: (ms) => { const step = recordedSteps?.at(-1); if (step && step.ms === undefined) step.ms = ms; },
  });
  socket.once('close', walker.destroy);
  let chase = false;
  let chaseTarget = 0;
  let chaseTimer: ReturnType<typeof setInterval> | undefined;
  let combatTimer: ReturnType<typeof setInterval> | undefined;
  function followTarget(): void {
    if (!chase || !chaseTarget) return;
    const targetY = SPAWN.y + (chaseTarget === 0x40000001 ? 2 : 4);
    if (player.x > SPAWN.x) walker.request('west');
    else if (player.x < SPAWN.x) walker.request('east');
    else if (targetY - player.y > 1) walker.request('south');
    else if (player.y - targetY > 1) walker.request('north');
  }
  socket.once('close', () => clearInterval(chaseTimer));


  // Private to this game connection. The fixture changes its UI only after
  // receiving a use packet with the carried thing's actual virtual address.
  const bagId = 106, foodId = 107, corpseItem = 118, corpseWindow = 3;
  let carriedFixture = false;
  let bags: ReturnType<typeof mockBags> | null = null;
  let foodInCorpse = true;
  let backpackWindow: number | null = null;
  let lootFixture = false;
  let corpseId: number | null = null;
  let nested = false;
  let nestedWindow: number | null = null;
  /** As an 8.60 server says it: also a body on the floor has something around it, and Up there shows what lies on the tile. */
  let tileIsParent = false;
  let lootLimit = Infinity;
  let accepted = 0;
  const stackId = 114;
  const contents: {id:number;count:number}[] = [];
  function openLoot(id:number,inside=false):void {
    nested = inside;
    corpseId = id;
    const items = inside ? [] : contents;
    const w = new FrameWriter().u8(0x6e).u8(id).u16(inside ? bagId : corpseItem).str(inside ? 'Nested bag' : 'Training corpse')
      .u8(8).u8(Number(inside || tileIsParent)).u8(items.length);
    for (const item of items) {
      w.u16(item.id);
      if (item.id === stackId) w.u8(item.count);
    }
    send(w);
  }
  function fromLoot(p:Buffer) {
    if (!lootFixture || corpseId === null || nested || p.readUInt16LE(1) !== 0xffff || p.readUInt16LE(3) !== (0x40 | corpseId)) return;
    const slot = p[5], item = contents[slot];
    if (item && item.id === p.readUInt16LE(6) && p[8] === slot) return {id:corpseId,slot,item};
  }
  function moveLoot(p:Buffer): boolean {
    if (p.length !== 15) return false;
    const src = fromLoot(p);
    if (!src || p.readUInt16LE(9) !== 0xffff || p.readUInt16LE(11) !== 3 || p[13] !== 0) return false;
    const count = p[14];
    if (count < 1 || count > src.item.count) return false;
    if (accepted >= lootLimit) {
      send(new FrameWriter().u8(0xb4).u8(0x17).str('You cannot put more objects in this container.'));
    } else {
      accepted++;
      src.item.count -= count;
      if (src.item.count) send(new FrameWriter().u8(0x71).u8(src.id).u8(src.slot).u16(src.item.id).u8(src.item.count));
      else {
        contents.splice(src.slot,1);
        send(new FrameWriter().u8(0x72).u8(src.id).u8(src.slot));
      }
      send(new FrameWriter().u8(0xb4).u8(0x16).str('Backpack received '+count+' of '+src.item.id));
    }
    return true;
  }
  function fixtureWindow(id: number, name: string, items: number[], hasParent = false, itemId = bagId): void {
    const w = new FrameWriter().u8(0x6e).u8(id).u16(itemId).str(name).u8(8).u8(Number(hasParent)).u8(items.length);
    for (const item of items) w.u16(item);
    send(w);
  }
  function useCarriedItem(p: Buffer): void {
    if (p.length !== 10 || p.readUInt16LE(1) !== 0xffff) return;
    const src = fromLoot(p);
    if (src) {
      if (src.item.id === bagId && p[9] === src.id) openLoot(src.id,true);
      else if (src.item.id === bagId && tileIsParent) {
        nestedWindow = p[9];
        fixtureWindow(nestedWindow, 'Nested bag', [], true);
      }
      if (src.item.id === foodId && p[9] === 0) {
        contents.splice(src.slot,1);
        send(new FrameWriter().u8(0x72).u8(src.id).u8(src.slot));
      }
      return;
    }
    if (!carriedFixture) return;
    const y = p.readUInt16LE(3), slot = p[5], item = p.readUInt16LE(6), stack = p[8], index = p[9];
    if (y === 3 && slot === 0 && stack === 3 && item === bagId) {
      if (backpackWindow !== null) {
        send(new FrameWriter().u8(0x6f).u8(backpackWindow));
        backpackWindow = null;
      } else if (index !== corpseWindow) {
        backpackWindow = index;
        fixtureWindow(index, 'My backpack', []);
      }
    } else if (y === (0x40 | corpseWindow) && stack === slot) {
      if (foodInCorpse && slot === 0 && item === foodId) {
        foodInCorpse = false;
        send(new FrameWriter().u8(0x72).u8(corpseWindow).u8(slot));
      } else if (slot === Number(foodInCorpse) && item === bagId && index === corpseWindow) {
        fixtureWindow(index, 'Nested bag', [], true);
      }
    }
  }

  let worldFixture = false, locked = false;
  /** Takes the rat (two tiles south) or the wolf (four) away for a new fixture. */
  const gone = new Set<number>();
  function takeAway(w: FrameWriter, ...south: number[]): FrameWriter {
    for (const dy of south) if (!gone.has(dy)) {
      gone.add(dy);
      const under = dy === 4 && process.env.MOCK_OCCLUSION_FIXTURE === '1' ? 2 : 1; // The wolf has a tall object on its tile.
      w.u8(0x6c).pos(SPAWN.x, SPAWN.y + dy, SPAWN.z).u8(under);
    }
    return w;
  }
  function placeWorldFixture(loose: boolean, rats = false): void {
    worldFixture = true;
    const w = takeAway(new FrameWriter(), 2, 4);
    // Protocol76::sendAddTileItem. Client DAT flags determine their stack priority.
    const items = [[100,100,loose ? 113 : corpseItem]];
    if (!lootFixture) items.push([101,100,108],[99,100,110],[100,101,111]);
    for (const [x,y,id] of items) {
      w.u8(0x6a).pos(x,y,7).u16(id);
    }
    if (rats) {
      writeCreature76(w.u8(0x6a).pos(99,100,7), 0x40000100, 'Rat');
      writeCreature76(w.u8(0x6a).pos(100,102,7), 0x40000101, 'Rat');
    }
    send(w);
  }
  // A standing sign east of the spawn and three blueberries on an empty bush south of it.
  let readFixture = false;
  let berries = 0;
  function placeReadFixture(food: boolean): void {
    readFixture = true;
    berries = 3;
    const w = takeAway(new FrameWriter(), 2, 4);
    if (food) w.u8(0x6a).pos(100,101,7).u16(116).u8(0x6a).pos(100,101,7).u16(117).u8(berries);
    else w.u8(0x6a).pos(101,100,7).u16(115);
    send(w);
  }
  function lookWorldItem(p: Buffer): void {
    if (!readFixture || p.length !== 9) return;
    const x = p.readUInt16LE(1), y = p.readUInt16LE(3);
    // Item::getDescription for an allowDistRead item with text, within four tiles.
    if (x === 101 && y === 100) send(new FrameWriter().u8(0xb4).u8(0x16).str('You see a sign.\nYou read: Welcome to the mock town.'));
  }
  function useWorldItem(p: Buffer): void {
    if (readFixture && p.length === 10 && p.readUInt16LE(1) === 100 && p.readUInt16LE(3) === 101 && p.readUInt16LE(6) === 117) {
      // food.lua: doRemoveItem(uid, 1), then the eating sound. Ground 0, bush 1, berries 2.
      berries--;
      const w = new FrameWriter();
      if (berries > 0) w.u8(0x6b).pos(100,101,7).u8(2).u16(117).u8(berries);
      else w.u8(0x6c).pos(100,101,7).u8(2);
      send(w.u8(0xb4).u8(0x16).str('Munch.'));
      return;
    }
    if (!worldFixture || p.length !== 10 || p[5] !== player.z) return;
    const x = p.readUInt16LE(1), y = p.readUInt16LE(3), id = p.readUInt16LE(6), stack = p[8];
    if (Math.max(Math.abs(x-player.x), Math.abs(y-player.y)) > 1) return;
    if (x === 101 && y === 100 && id === 109 && stack === 1) {
      send(new FrameWriter().u8(0x6b).pos(x,y,7).u8(stack).u16(108));
    } else if (locked && id === 108) {
      send(new FrameWriter().u8(0xb4).u8(0x17).str('It is locked.'));
    } else if (x === 101 && y === 100 && id === 108 && stack === 1 ||
      x === 100 && y === 101 && id === 111 && stack === 1) {
      send(new FrameWriter().u8(0x6b).pos(x,y,7).u8(stack).u16(id+1));
    } else if (x === 99 && y === 100 && id === 110 && stack === 1) {
      player.z = 6;
      const w = new FrameWriter().u8(0x64).pos(player.x,player.y,player.z);
      writeMapArea(w,18,14,player.z,player.x-8,strip);
      send(w);
    } else if (x === 100 && y === 100 && id === corpseItem && stack === 2) {
      if (lootFixture) openLoot(p[9]);
      else fixtureWindow(p[9], 'Training corpse', [foodId,bagId]);
    } else if (killed && x === 101 && y === 101 && id === corpseItem && stack === 1) openLoot(p[9]);
  }

  // A rat dies on the free tile south-east of the spawn, as Creature::onDie sends it: no health,
  // the player's experience, the body, and the rat goes.
  let killed = false;
  function killRat(limit: number): void {
    lootFixture = worldFixture = killed = true;
    lootLimit = limit;
    accepted = 0;
    contents.splice(0, contents.length, {id:stackId,count:5}, {id:foodId,count:1});
    const w = new FrameWriter().u8(0x6a).pos(101,101,7);
    writeCreature76(w, 0x40000002, 'Rat');
    send(w.u8(0x8c).u32(0x40000002).u8(0).u8(0x84).pos(player.x,player.y,player.z).u8(215).str('5')
      .u8(0x6a).pos(101,101,7).u16(corpseItem).u8(0x6c).pos(101,101,7).u8(1));
  }

  // An NPC that answers hi / trade / yes / no / bye like the Lua npcsystem and
  // opens the Jamera shop window (Protocol76::sendShopWindow / sendShopGoods).
  const npcId = 0x80000001, npcName = 'Sam';
  let npc: { x: number; y: number; focused: boolean } | null = null;
  /** `fixture npc hit` / `fixture npc poison`: the player loses 30 health to someone in view, or to a snake long gone. */
  let hitHealth = 150;
  const catalog = [
    { serverId: bagId, name: 'bag', buy: 4, sell: 2 },
    { serverId: foodId, name: 'bread', buy: 3, sell: 1 },
  ];
  const shopState = { open: false, money: 50, owned: new Map<number, number>([[bagId, 0], [foodId, 2]]) };
  function placeNpc(): void {
    // Three tiles east of the player: close enough to see, too far to be heard.
    npc = { x: player.x + 3, y: player.y, focused: false };
    const w = new FrameWriter().u8(0x6a).pos(npc.x, npc.y, player.z);
    writeCreature76(w, npcId, npcName);
    send(w);
  }
  function npcSay(text: string): FrameWriter {
    return new FrameWriter().u8(0xaa).str(npcName).u8(0x01).pos(npc?.x ?? 0, npc?.y ?? 0, player.z).str(text);
  }
  function shopGoods(w: FrameWriter): FrameWriter {
    const sellable = catalog.filter(item => item.sell > 0);
    w.u8(0x7b).u32(shopState.money).u8(sellable.length);
    for (const item of sellable) w.u16(item.serverId).u16(shopState.owned.get(item.serverId) ?? 0);
    return w;
  }
  /** npchandler.lua: the NPC hears within talkRadius 5, straight-line. */
  function npcHears(): boolean {
    return !!npc && Math.hypot(npc.x - player.x, npc.y - player.y) <= 5;
  }
  function npcAnswer(text: string): boolean {
    if (!npc || !npcHears()) return false;
    const word = text.toLowerCase();
    if (word === 'hi' || word === 'hello') {
      npc.focused = true;
      send(npcSay('Hello, Trinity! I sell {bags} and {bread}. Say {trade}.'));
    } else if (!npc.focused) {
      return false;
    } else if (word === 'trade') {
      shopState.open = true;
      const w = npcSay('Have a look at my wares.').u8(0x7a).str(npcName).u16(catalog.length);
      for (const item of catalog) w.u16(item.serverId).u16(item.serverId).u8(0).str(item.name).u32(item.buy).u32(item.sell);
      send(shopGoods(w));
    } else if (word === 'bye') {
      npc.focused = false;
      shopState.open = false;
      send(npcSay('Good bye, Trinity.'));
    } else if (word === 'no') {
      // MESSAGE_WALKAWAY: the NPC turns its back and wanders out of range.
      npc.focused = false;
      const from = { x: npc.x, y: npc.y };
      npc.x += 3;
      send(npcSay('Fine. I have work to do.').u8(0x6d).pos(from.x, from.y, player.z).u8(1).pos(npc.x, npc.y, player.z));
    } else if (word === 'bags') {
      send(npcSay('They carry {bread}, tools from {Thais} and whatever you find in the {old mine}. Ask me about my {job}, the {harbour}, the {weather}, the {king}, {rumours}, {fishing} or {monsters}.'));
    } else if (word === 'bread') {
      send(npcSay('Baked this morning with flour from the mill behind the hill. Do not forget to look at my {bags}.'));
    } else if (word === 'yes') {
      send(npcSay('Yes? What do you need?'));
    } else return false;
    return true;
  }
  function shopTrade(p: Buffer, buy: boolean): void {
    if (!shopState.open || p.length !== 5) return;
    const item = catalog.find(entry => entry.serverId === p.readUInt16LE(1));
    const amount = p[4];
    if (!item || amount < 1) return;
    const owned = shopState.owned.get(item.serverId) ?? 0;
    if (buy) {
      if (shopState.money < item.buy * amount) return;
      shopState.money -= item.buy * amount;
      shopState.owned.set(item.serverId, owned + amount);
    } else {
      if (owned < amount) return;
      shopState.money += item.sell * amount;
      shopState.owned.set(item.serverId, owned - amount);
    }
    const verb = buy ? 'Bought' : 'Sold';
    send(shopGoods(new FrameWriter()).u8(0xb4).u8(0x16)
      .str(`${verb} ${amount}x ${item.name} for ${(buy ? item.buy : item.sell) * amount} gold.`));
  }

  // Screen catalogue fixtures run only in the production-layout smoke harness.
  // Layouts follow Protocol76::sendContainer, sendTextWindow and sendTradeItemRequest.
  let shownWindow = false;
  function layoutFixture(text: string): boolean {
    if (process.env.TV_LAYOUT_FIXTURES !== '1' && process.env.MOCK_PACING_FIXTURE !== '1') return false;
    const w = new FrameWriter();
    switch (text) {
      case 'fixture container': shownWindow = true; w.u8(0x6e).u8(0).u16(GROUND_ID).str('Backpack').u8(8).u8(0).u8(1).u16(GROUND_ID); break;
      // Jamera shop extension, Protocol76::sendShopWindow at 95e873b.
      case 'fixture shop':
        w.u8(0x7a).str('Merchant').u16(1).u16(GROUND_ID).u16(GROUND_ID).u8(0).str('Herbs').u32(4).u32(1);
        break;
      case 'fixture letter': w.u8(0x96).u32(1).u16(GROUND_ID).u16(4).str('Home').str(''); break;
      case 'fixture trade': w.u8(0x7e).str('Other player').u8(1).u16(GROUND_ID); break;
      case 'fixture death': w.u8(0xb4).u8(0x13).str('You are dead.'); break;
      default: return false;
    }
    send(w);
    return true;
  }

  function handlePacket(payload: Buffer): void {
    const opcode = payload[0];
    if (!entered) {
      account = payload.length >= 10 ? payload.readUInt32LE(6) : 0;
      if (account === 46811 && payload.subarray(12, 12 + payload.readUInt16LE(10)).toString('latin1') !== 'Trinity') {
        socket.end(new FrameWriter().u8(0x14).str('Wrong mock character.').frame());
        return;
      }
      // Reserved synthetic account: Protocol76::disconnectClient sends
      // U8 0x14 + reason string, then closes the socket.
      if (refuseGame.delete(account)) {
        socket.end(new FrameWriter().u8(0x14).str('Mock character refused.').frame());
        return;
      }
      if (account === REFUSED_ACCOUNT) {
        socket.end(new FrameWriter().u8(0x14).str('Mock refusal: the server is closed for maintenance.').frame());
        return;
      }
      if (queueReconnect.delete(account) || ((account === 47001 || account === 47002) && !queuedAccounts.delete(account))) {
        queuedAccounts.add(account);
        // Protocol76::login sends the message and wait seconds, then closes the socket.
        socket.end(new FrameWriter().u8(0x16).str('Mock queue position 3.').u8(4).frame());
        return;
      }
      enterGame(); // first packet on the game socket is the game login
      return;
    }
    switch (opcode) {
      case 0x14: socket.end(); break; // deliberate logout
      case 0x8c: lookWorldItem(payload); break;
      case 0x82:
        if (bags) { bags.use(payload); break; }
        if (payload.length === 10 && payload.readUInt16LE(1) === 0xffff) useCarriedItem(payload);
        else useWorldItem(payload);
        break;
      case 0x78:
        if (payload.length === 15 && payload.readUInt16LE(6) === 0x63) {
          const x = payload.readUInt16LE(1), y = payload.readUInt16LE(3), z = payload[5];
          const tx = payload.readUInt16LE(9), ty = payload.readUInt16LE(11);
          const far = Math.max(Math.abs(x - tx), Math.abs(y - ty)) > 1;
          // The other player at spawn refuses to be pushed.
          const reply = far || x === SPAWN.x && y === SPAWN.y - 1
            ? new FrameWriter().u8(0xb4).u8(0x17).str(far ? 'Destination is out of reach.' : 'You cannot move this object.')
            : new FrameWriter().u8(0x6d).pos(x,y,z).u8(payload[8]).pos(tx,ty,payload[13]);
          setTimeout(() => { if (!socket.destroyed) send(reply); }, 300);
          break;
        }
        if (payload.length === 15 && payload.readUInt16LE(6) === corpseItem && payload.readUInt16LE(1) === 99
          && payload.readUInt16LE(3) === 100 && payload[8] === 1 && payload.readUInt16LE(9) !== 0xffff) {
          send(new FrameWriter().u8(0x6c).pos(99,100,7).u8(1)
            .u8(0x6a).pos(payload.readUInt16LE(9),payload.readUInt16LE(11),payload[13]).u16(corpseItem));
          break;
        }
        if (bags) { bags.move(payload); break; }
        if (moveLoot(payload)) break;
        if (worldFixture && payload.length === 15 && payload[14] === 1 && payload.readUInt16LE(1) === 100 && payload.readUInt16LE(3) === 100
          && payload[5] === 7 && payload.readUInt16LE(6) === 113 && payload[8] === 2
          && payload.readUInt16LE(9) === 0xffff && payload.readUInt16LE(11) === 3 && payload[13] === 0) {
          send(new FrameWriter().u8(0x6c).pos(100,100,7).u8(2));
        }
        break;
      case 0xd2:
        send(new FrameWriter().u8(0xc8).u8(128).u8(78).u8(69).u8(58).u8(95).u8(128).u8(131));
        break;
      case 0xd3:
        if (payload.length === 6 && payload[1] >= 128 && payload[1] <= 131) {
          const w = new FrameWriter().u8(0x8e).u32(PLAYER_ID);
          for (const byte of payload.subarray(1)) w.u8(byte);
          send(w);
        }
        break;

      case 0x6f: case 0x70: case 0x71: case 0x72: {
        const w = new FrameWriter();
        w.u8(0x6b).pos(player.x,player.y,player.z).u8(1).u16(0x63).u32(PLAYER_ID).u8(opcode - 0x6f);
        send(w);
        break;
      }
      // Protocol76::parseAutoWalk: a count, then 1 east, 2 north-east … 8 south-east.
      case 0x64:
        walker.walkRoute([...payload.subarray(2, 2 + payload[1])].map(byte => routeDirections[byte - 1]));
        break;
      case 0x69: walker.stop(); break;
      case 0x65: case 0x66: case 0x67: case 0x68:
      case 0x6a: case 0x6b: case 0x6c: case 0x6d:
        walker.request(moveOpcodes[opcode]);
        break;
      // Channels as the jamera server numbers them (enums.h): list (0xAB),
      // join (0xAC), leave (no answer), private conversation (0xAD).
      case 0x97: {
        const list = new FrameWriter().u8(0xab).u8(MOCK_CHANNELS.length);
        for (const [id, name] of MOCK_CHANNELS) list.u16(id).str(name);
        send(list);
        break;
      }
      case 0x98: {
        if (payload.length < 3) break;
        const channel = MOCK_CHANNELS.find(([id]) => id === payload.readUInt16LE(1));
        if (channel) send(new FrameWriter().u8(0xac).u16(channel[0]).str(channel[1]));
        break;
      }
      case 0x99: break;
      case 0x9a: {
        const len = payload.readUInt16LE(1);
        send(new FrameWriter().u8(0xad).str(payload.subarray(3, 3 + len).toString('latin1')));
        break;
      }
      case 0xa0:
        if (account === 58501 && payload.length === 4) chase = payload[2] === 1;
        break;
      // Party opcodes 0xA3-0xA7: just enough server behaviour to light the
      // shields the way Player::getPartyShield does (other player id 0x10000002).
      case 0xa3: case 0xa4: case 0xa5: case 0xa6: {
        if (payload.length !== 5 || payload.readUInt32LE(1) !== 0x10000002) break;
        const other = opcode === 0xa3 ? 2 : opcode === 0xa4 ? 4 : opcode === 0xa6 ? 4 : 0;
        const self = opcode === 0xa4 ? 3 : 0;
        send(new FrameWriter().u8(0x91).u32(0x10000002).u8(other).u8(0x91).u32(PLAYER_ID).u8(self));
        break;
      }
      case 0xa7:
        send(new FrameWriter().u8(0x91).u32(0x10000002).u8(0).u8(0x91).u32(PLAYER_ID).u8(0));
        break;
      case 0xa1: {
        if (payload.length !== 5) break;
        const id = payload.readUInt32LE(1);
        if (account === 58501) {
          chaseTarget = id;
          if (!chaseTimer) chaseTimer = setInterval(followTarget,250);
        }
        const reply = new FrameWriter().u8(0xb4).u8(0x11).str('Target ' + id);
        // First monster dies. The other stays visible but refuses the attack.
        if (simulateTargetLoss && id === 0x40000001) reply.u8(0x8c).u32(id).u8(0);
        if (simulateTargetLoss || id === 0) reply.u8(0xa3);
        if (account === 62101 && id === 0) {
          const notice = new FrameWriter().u8(0xb4).u8(0x11).str('Battle updated').frame();
          // Two complete replies can reach the proxy in the same TCP read.
          socket.write(Buffer.concat([notice, reply.frame()]));
        } else send(reply);
        break;
      }
      case 0xbe: // cancel move: drop attack/follow target and stop walking
        chaseTarget = 0;
        walker.stop();
        // Same acknowledgement the mock gives Attack(0): the server's
        // playerCancelAttackAndFollow clears the target and sends 0xA3.
        send(new FrameWriter().u8(0xb4).u8(0x11).str('Target 0').u8(0xa3));
        break;
      case 0x7a: shopTrade(payload, true); break;
      case 0x7b: shopTrade(payload, false); break;
      case 0x7c:
        // The server ends the shop session without an echo (Protocol76::parseShopClose).
        shopState.open = false;
        if (process.env.TV_LAYOUT_FIXTURES === '1' || process.env.MOCK_PACING_FIXTURE === '1') send(new FrameWriter().u8(0x7c));
        break;
      case 0x80:
        if (process.env.TV_LAYOUT_FIXTURES === '1' || process.env.MOCK_PACING_FIXTURE === '1') send(new FrameWriter().u8(0x7f));
        break;
      case 0xcb:
        if (payload.length === 6) bags?.browse(payload.readUInt16LE(1), payload.readUInt16LE(3), payload[5]);
        break;
      case 0x88:
        if (bags) { bags.up(payload[1]); break; }
        if (tileIsParent && payload[1] === nestedWindow) { openLoot(nestedWindow, false); nestedWindow = null; }
        else if (lootFixture && nested && payload[1] === corpseId) openLoot(corpseId,false);
        else if (tileIsParent && payload[1] === corpseId) fixtureWindow(corpseId, 'Browse Field', [corpseItem]);
        else if (carriedFixture && payload[1] === corpseWindow) fixtureWindow(corpseWindow, 'Mock corpse', foodInCorpse ? [foodId, bagId] : [bagId], false, GROUND_ID);
        break;
      case 0x87:
        if (bags) { bags.close(payload[1]); break; }
        if (lootFixture && payload[1] === corpseId) {
          corpseId = null; send(new FrameWriter().u8(0x6f).u8(payload[1])); break;
        }
        if (payload[1] === nestedWindow) nestedWindow = null;
        if (carriedFixture && payload[1] === backpackWindow) backpackWindow = null;
        // The client also closes windows that are not open, at login: no answer to those.
        if (carriedFixture || shownWindow) send(new FrameWriter().u8(0x6f).u8(payload[1]));
        shownWindow = false;
        break;
      case 0x96: { // say → echo back as creature speech
        // Channel talk (0x05: U16 channel, text) echoes into that channel as
        // Trinity; a private message (0x04: name, text) is answered by the
        // receiver with the same text.
        if (payload[1] === 0x05) {
          const channelId = payload.readUInt16LE(2);
          const textLen = payload.readUInt16LE(4);
          send(new FrameWriter().u8(0xaa).str('Trinity').u8(0x05).u16(channelId)
            .str(payload.subarray(6, 6 + textLen).toString('latin1')));
          break;
        }
        if (payload[1] === 0x04) {
          const nameLen = payload.readUInt16LE(2);
          const name = payload.subarray(4, 4 + nameLen).toString('latin1');
          const textLen = payload.readUInt16LE(4 + nameLen);
          const text = payload.subarray(6 + nameLen, 6 + nameLen + textLen).toString('latin1');
          send(new FrameWriter().u8(0xaa).str(name).u8(0x04).str(`echo: ${text}`));
          break;
        }
        // payload: opcode, U8 type, string text
        const len = payload[2] | (payload[3] << 8);
        let text = payload.subarray(4, 4 + len).toString('latin1');
        if (text === 'fixture diagnostics warning') {
          send(new FrameWriter().u8(0xfe)); break;
        }
        if (text === 'fixture loot' || text === 'fixture loot full' || text === 'fixture loot tile') {
          bags = null;
          lootFixture = true;
          carriedFixture = tileIsParent = text === 'fixture loot tile';
          contents.splice(0,contents.length,{id:stackId,count:5},{id:foodId,count:1},{id:bagId,count:1});
          lootLimit = text === 'fixture loot full' ? 1 : Infinity;
          accepted = 0;
          send(new FrameWriter().u8(0x78).u8(3).u16(bagId));
          if (!worldFixture) placeWorldFixture(false);
          break;
        }
        if (text === 'fixture calm') { // Full health, and the rat near the player is gone.
          send(takeAway(new FrameWriter().u8(0x8c).u32(0x40000001).u8(0), 2)
            .u8(0xa0).u16(185).u16(185).u16(400).u32(4200).u16(8).u8(50)
            .u16(35).u16(90).u8(2).u8(20).u8(100));
          break;
        }
        if (text === 'fixture loot damage' && lootFixture) {
          send(new FrameWriter().u8(0xa0).u16(75).u16(150).u16(350).u32(0).u16(1).u8(0)
            .u16(30).u16(30).u8(0).u8(0).u8(100)
            .u8(0xb4).u8(0x14).str('You lose 75 hitpoints due to an attack by Other player.')); break;
        }
        if (process.env.MOCK_PACING_FIXTURE === '1' && text === 'fixture record steps') {
          strip = true;
          recordedSteps = [];
          const map = new FrameWriter().u8(0x64).pos(player.x, player.y, player.z);
          writeMapArea(map, 18, 14, player.z, player.x - 8, strip);
          send(map);
        }
        if (text === 'fixture step times' && recordedSteps) {
          text = 'Executed steps ' + JSON.stringify(recordedSteps);
          recordedSteps = undefined;
        }
        if (text === 'fixture idle tile edit' || text === 'fixture idle tile and roof edit') {
          // Two adjacent update opcodes in one frame, then no speech or movement.
          const updates = new FrameWriter();
          for (const item of [102, 105]) {
            updates.u8(0x69).pos(SPAWN.x - 2, SPAWN.y, SPAWN.z).u16(item).u16(0xff00);
          }
          if (text === 'fixture idle tile and roof edit') {
            updates.u8(0x69).pos(SPAWN.x, SPAWN.y, SPAWN.z - 1).u16(105).u16(0xff00);
          }
          send(updates);
          break;
        }
        if (text === 'fixture combat' && !combatTimer) {
          // Perf harness (scripts/perf-long-frames.mjs): a running fight next
          // to the player — a missile, a hit effect, a damage number and
          // health bars every 600 ms until the connection closes.
          let round = 0;
          combatTimer = setInterval(() => {
            round++;
            const rat = { x: SPAWN.x, y: SPAWN.y + 2, z: SPAWN.z };
            send(new FrameWriter()
              .u8(0x85).pos(player.x, player.y, player.z).pos(rat.x, rat.y, rat.z).u8(1 + (round % 4))
              .u8(0x83).pos(rat.x, rat.y, rat.z).u8(1 + (round % 12))
              .u8(0x84).pos(rat.x, rat.y, rat.z).u8(180).str(String(5 + (round % 20)))
              .u8(0x8c).u32(0x40000001).u8(100 - (round % 50))
              .u8(0xa0).u16(150 - (round % 30)).u16(185).u16(400).u32(4200 + round).u16(8).u8(50)
              .u16(35).u16(90).u8(2).u8(20).u8(100));
          }, 600);
          socket.once('close', () => clearInterval(combatTimer));
          break;
        }
        if (text === 'fixture fast') { // A tile of grass in 200 ms, as with haste.
          speed = 750;
          send(new FrameWriter().u8(0x8f).u32(PLAYER_ID).u16(speed));
          break;
        }
        if (text === 'fixture night') {
          send(new FrameWriter().u8(0x82).u8(40).u8(215));
          break;
        }
        if (text === 'fixture markers on' || text === 'fixture markers off') {
          const marked = text === 'fixture markers on';
          send(new FrameWriter().u8(0x90).u32(0x10000002).u8(marked ? 4 : 0)
            .u8(0x91).u32(0x10000002).u8(marked ? 4 : 0));
          break;
        }
        if (text === 'fixture party invitation') {
          send(new FrameWriter().u8(0x91).u32(0x10000002).u8(1));
          break;
        }
        if (text === 'fixture carried items') {
          carriedFixture = true;
          foodInCorpse = true;
          send(new FrameWriter().u8(0x78).u8(3).u16(bagId));
          fixtureWindow(corpseWindow, 'Mock corpse', [foodId, bagId], false, GROUND_ID);
          break;
        }
        if (text === 'fixture text' || text === 'fixture long text') {
          const lines = ['Welcome to the island!', '', ...Array.from({length: 24}, (_, i) => i % 4 === 3 ? '' : `Line ${i + 1}: a cave in the north-east with a helmet.`), 'The end.'];
          send(new FrameWriter().u8(0x96).u32(1).u16(GROUND_ID).u16(4).str(text === 'fixture text' ? 'Home' : lines.join('\n')).str(''));
          break;
        }
        if (text === 'fixture attack') { send(new FrameWriter().u8(0x86).u32(0x40000001).u8(0)); break; }
        if (text === 'fixture depot') { fixtureWindow(10, 'Depot', [bagId], false, GROUND_ID); break; }
        if (text === 'fixture inventory' || text === 'fixture inventory page') {
          bags = mockBags(send, () => new FrameWriter(), () => player, false, text === 'fixture inventory page' ? 'sorting' : 'inventory');
          break;
        }
        if (text === 'fixture kill' || text === 'fixture kill full') {
          killRat(text === 'fixture kill' ? Infinity : 1);
          break;
        }
        if (text === 'fixture push') {
          const w = new FrameWriter().u8(0x6a).pos(99,100,7).u16(corpseItem);
          if (process.env.MOCK_OCCLUSION_FIXTURE === '1') w.u8(0x6c).pos(101,102,7).u8(1);
          send(w);
          break;
        }
        if (text === 'fixture npc') {
          placeNpc();
          break;
        }
        if (text === 'fixture npc hit' || text === 'fixture npc poison') {
          // Player::drainHealth: sendStats, then the damage line.
          hitHealth -= 30;
          send(new FrameWriter().u8(0xa0).u16(hitHealth).u16(185).u16(400).u32(4200).u16(8).u8(50)
            .u16(35).u16(90).u8(2).u8(20).u8(100)
            .u8(0xb4).u8(0x14).str('You lose 30 hitpoints due to an attack by ' + (text.endsWith('hit') ? 'Other player.' : 'a snake.')));
          break;
        }
        if (text === 'fixture world dog') {
          worldFixture = locked = true;
          const w = takeAway(new FrameWriter(), 2, 4).u8(0x6a).pos(101,100,7).u16(109);
          writeCreature76(w.u8(0x6a).pos(103,100,7), 0x40000100, 'Dog');
          send(w);
          break;
        }
        if (text === 'fixture world read' || text === 'fixture world food') {
          placeReadFixture(text === 'fixture world food');
          break;
        }
        if (text === 'fixture world use' || text === 'fixture world pickup' || text === 'fixture world rats') {
          placeWorldFixture(text === 'fixture world pickup', text === 'fixture world rats');
          break;
        }
        if (text === 'fixture lose the line' && bags) {
          stayed.set(account, bags);
          socket.end();
          break;
        }
        if (text === 'fixture drop session' || text === 'fixture refuse game reconnect' || text === 'fixture refuse reconnect') {
          if (text === 'fixture refuse game reconnect') refuseGame.add(account);
          if (text === 'fixture refuse reconnect') refusedLoginAttempts.set(account, account === 46803 ? 3 : 1);
          if (account === 46810) queueReconnect.add(account);
          socket.end();
          break;
        }
        if (text === 'fixture training statue') {
          // A game that the server ends on purpose: its words, then nothing more.
          send(new FrameWriter().u8(0x14).str('You are training now. Come back after more than 10 minutes to get your skills.'));
          socket.end();
          break;
        }
        if (text === 'fixture target loss') simulateTargetLoss = true;
        if (layoutFixture(text)) break;
        const w = new FrameWriter();
        w.u8(0xaa).str('Trinity').u8(0x01).pos(player.x, player.y, player.z).str(text);
        send(w);
        npcAnswer(text);
        break;
      }
      default: break; // ping replies etc. — nothing to do
    }
  }

  socket.on('data', (data: Buffer) => {
    buffered = Buffer.concat([buffered, data]);
    while (buffered.length >= 2) {
      const len = buffered[0] | (buffered[1] << 8);
      if (buffered.length < 2 + len) break;
      handlePacket(buffered.subarray(2, 2 + len));
      buffered = buffered.subarray(2 + len);
    }
  });
  socket.on('error', () => socket.destroy());
});

if (process.env.MOCK_PROTOCOL === '860') {
  startMock860(LOGIN_PORT, GAME_PORT);
} else {
  loginServer.listen(LOGIN_PORT, '127.0.0.1', () => {
    console.log(`mock OT login server on 127.0.0.1:${LOGIN_PORT}`);
  });
  gameServer.listen(GAME_PORT, '127.0.0.1', () => {
    console.log(`mock OT game server on 127.0.0.1:${GAME_PORT}`);
  });
}
