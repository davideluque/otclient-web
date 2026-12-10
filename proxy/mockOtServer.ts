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
 */

import * as net from 'node:net';
import { createMockWalker, type MockDirection } from './mockWalkPacing';

const LOGIN_PORT = parseInt(process.env['OT_LOGIN_PORT'] ?? '7171', 10);
const GAME_PORT = parseInt(process.env['OT_GAME_PORT'] ?? '7172', 10);

/** Ground item the map is paved with. 102 = 7.6 grass (plain, non-stackable). */
const GROUND_ID = parseInt(process.env['MOCK_GROUND_ID'] ?? '102', 10);

const PLAYER_SPEED = 220;
const groundAt = (x: number, strip: boolean) => strip && x % 2 === 0 ? 101 : GROUND_ID;
const directions = {
  north: [0, -1, 0x65], east: [1, 0, 0x66], south: [0, 1, 0x67], west: [-1, 0, 0x68],
} as const;

const PLAYER_ID = 0x10000001;
const SPAWN = { x: 100, y: 100, z: 7 };

class FrameWriter {
  private bytes: number[] = [];

  u8(v: number): this { this.bytes.push(v & 0xff); return this; }
  u16(v: number): this { this.bytes.push(v & 0xff, (v >> 8) & 0xff); return this; }
  u32(v: number): this {
    this.bytes.push(v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >>> 24) & 0xff);
    return this;
  }
  str(s: string): this {
    this.u16(s.length);
    for (const ch of s) this.bytes.push(ch.charCodeAt(0) & 0xff);
    return this;
  }
  pos(x: number, y: number, z: number): this { return this.u16(x).u16(y).u8(z); }

  /** Length-prefixed frame, ready for the TCP socket. */
  frame(): Buffer {
    const len = this.bytes.length;
    return Buffer.from([len & 0xff, (len >> 8) & 0xff, ...this.bytes]);
  }
}

/**
 * Emit a rectangular map description: grass on floor 7 inside the area,
 * every other visible floor empty — using the same shared-skip-marker
 * encoding as GetMapDescription (markers cover 1 + count cells).
 */
const stress = process.env.TV_STRESS === '1';
// Thirty independent north/south lanes in the initial 18 × 14 view.
// Keep the centre column clear for the player and the normal targeting fixtures.
const lanes = Array.from({length:30}, (_,i) => ({
  col: 2 + (i % 6) * 2 + (i % 6 >= 3 ? 1 : 0),
  row: 1 + Math.floor(i / 6) * 2,
  id: 0x40000100 + i,
}));

function writeMapArea(w: FrameWriter, width: number, height: number, playerZ: number, left: number, strip: boolean): void {
  const floors = playerZ <= 7 ? [7, 6, 5, 4, 3, 2, 1, 0] : [playerZ - 2, playerZ - 1, playerZ, playerZ + 1, playerZ + 2];
  const occlusionScene = process.env.MOCK_OCCLUSION_FIXTURE === '1' && width === 18 && height === 14;
  for (const z of floors) {
    if (z === playerZ) {
      // Grass tiles: ground item, then a zero-skip slot terminator each.
      // The player creature goes on the tile matching the SelfAppear
      // position — only in the INITIAL full-map description. Cells run
      // column-major (x outer, y inner, like GetMapDescription), so the
      // window starting at (x-8, y-6) puts the player at column 8 row 6
      // = cell 8*height + 6. Movement row/column slices must not repeat
      // the creature or every step would duplicate the player.
      const isFullMap = width === 18 && height === 14;
      const playerCell = 8 * height + 6;
      const neighbours = new Map<number, [number, string]>([
        [playerCell, [PLAYER_ID, 'Trinity']],
        [playerCell - 1, [0x10000002, 'Other player']],
        [playerCell + 2, [0x40000001, 'Rat']],
        [playerCell + 4, [0x40000002, 'Wolf']],
      ]);
      if (stress && isFullMap) for (const lane of lanes) {
        neighbours.set(lane.col * height + lane.row, [lane.id, 'Training rat']);
      }
      for (let i = 0; i < width * height; i++) {
        w.u16(groundAt(left + Math.floor(i / height), strip));
        if (occlusionScene && i === playerCell + height + 2) w.u16(103); // tall object east of rat
        if (occlusionScene && i === playerCell + 4) w.u16(104); // always-on-top on wolf
        const creature = isFullMap && (z === SPAWN.z || i === playerCell) ? neighbours.get(i) : undefined;
        if (creature) {
          // The player stands on the first tile (known-creature form not
          // needed — 0x61 introduces it with name + outfit).
          w.u16(0x61);
          w.u32(0); // removeKnown
          w.u32(creature[0]);
          w.str(creature[1]);
          w.u8(100); // health %
          w.u8(2);   // direction: south
          w.u8(128); // lookType (citizen)
          w.u8(78).u8(69).u8(58).u8(95); // colors — the server schema's new-character defaults
          w.u8(0).u8(0); // light
          w.u16(PLAYER_SPEED); // speed
          w.u8(0).u8(0); // skull, shield
        }
        w.u8(0x00).u8(0xff);
      }
    } else {
      // Whole floor empty.
      let cells = width * height;
      if (occlusionScene && z === playerZ - 1) {
        const roofCell = 11 * height + 4;
        w.u8(roofCell - 1).u8(0xff);
        w.u16(105).u8(0).u8(0xff);
        cells -= roofCell + 1;
      }
      while (cells > 0) {
        const chunk = Math.min(cells, 256);
        w.u8(chunk - 1).u8(0xff);
        cells -= chunk;
      }
    }
  }
}

// --- Login server -----------------------------------------------------

const refusedLoginAttempts = new Map<number, number>();
const refuseGame = new Set<number>();
const queueReconnect = new Set<number>();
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

  let recordedSteps: Array<{ x: number; at: number }> | undefined;
  function executeMove(direction: MockDirection, at: number): void {
    const [dx, dy, opcode] = directions[direction];
    player.x += dx;
    player.y += dy;
    const w = new FrameWriter();
    w.u8(opcode);
    // The new edge slice: a column for east/west, a row for north/south.
    const left = dx === 1 ? player.x + 9 : player.x - 8;
    writeMapArea(w, dx !== 0 ? 1 : 18, dx !== 0 ? 14 : 1, player.z, left, strip);
    if (recordedSteps && recordedSteps.length < 16) recordedSteps.push({ x: player.x, at: Math.round(at) });
    send(w);
  }

  const walker = createMockWalker(executeMove, () => {
    if (process.env.MOCK_INSTANT_STEPS === '1') return 0;
    const id = groundAt(player.x, strip);
    const groundSpeed = id === 100 || id === 101 || id === 105 ? 100 : 150;
    return Math.floor(1000 * groundSpeed / PLAYER_SPEED);
  }, { preciseDeadlines: process.env.MOCK_PRECISE_WALK_DEADLINES === '1' });
  socket.once('close', walker.destroy);
  let chase = false;
  let chaseTarget = 0;
  let chaseTimer: ReturnType<typeof setInterval> | undefined;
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
  const bagId = 106, foodId = 107, corpseWindow = 3;
  let carriedFixture = false;
  let foodInCorpse = true;
  let backpackWindow: number | null = null;
  let lootFixture = false;
  let corpseId: number | null = null;
  let nested = false;
  let lootLimit = Infinity;
  let accepted = 0;
  const stackId = 114;
  const contents: {id:number;count:number}[] = [];
  function openLoot(id:number,inside=false):void {
    nested = inside;
    corpseId = id;
    const items = inside ? [] : contents;
    const w = new FrameWriter().u8(0x6e).u8(id).u16(bagId).str(inside ? 'Nested bag' : 'Training corpse')
      .u8(8).u8(Number(inside)).u8(items.length);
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
  function fixtureWindow(id: number, name: string, items: number[], hasParent = false): void {
    const w = new FrameWriter().u8(0x6e).u8(id).u16(bagId).str(name).u8(8).u8(Number(hasParent)).u8(items.length);
    for (const item of items) w.u16(item);
    send(w);
  }
  function useCarriedItem(p: Buffer): void {
    if (p.length !== 10 || p.readUInt16LE(1) !== 0xffff) return;
    const src = fromLoot(p);
    if (src) {
      if (src.item.id === bagId && p[9] === src.id) openLoot(src.id,true);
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

  let worldFixture = false;
  function placeWorldFixture(loose: boolean): void {
    worldFixture = true;
    const w = new FrameWriter();
    // Protocol76::sendAddTileItem. Client DAT flags determine their stack priority.
    for (const [x,y,id] of [[101,100,108],[99,100,110],[100,101,111],[100,100,loose ? 113 : bagId]]) {
      w.u8(0x6a).pos(x,y,7).u16(id);
    }
    send(w);
  }
  function useWorldItem(p: Buffer): void {
    if (!worldFixture || p.length !== 10 || p[5] !== player.z) return;
    const x = p.readUInt16LE(1), y = p.readUInt16LE(3), id = p.readUInt16LE(6), stack = p[8];
    if (Math.max(Math.abs(x-player.x), Math.abs(y-player.y)) > 1) return;
    if (x === 101 && y === 100 && id === 108 && stack === 1 ||
      x === 100 && y === 101 && id === 111 && stack === 1) {
      send(new FrameWriter().u8(0x6b).pos(x,y,7).u8(stack).u16(id+1));
    } else if (x === 99 && y === 100 && id === 110 && stack === 1) {
      player.z = 6;
      const w = new FrameWriter().u8(0x64).pos(player.x,player.y,player.z);
      writeMapArea(w,18,14,player.z,player.x-8,strip);
      send(w);
    } else if (x === 100 && y === 100 && id === bagId && stack === 2) {
      if (lootFixture) openLoot(p[9]);
      else fixtureWindow(p[9], 'Training corpse', [foodId,bagId]);
    }
  }

  // Screen catalogue fixtures run only in the production-layout smoke harness.
  // Layouts follow Protocol76::sendContainer, sendTextWindow and sendTradeItemRequest.
  function layoutFixture(text: string): boolean {
    if (process.env.TV_LAYOUT_FIXTURES !== '1') return false;
    const w = new FrameWriter();
    switch (text) {
      case 'fixture container': w.u8(0x6e).u8(0).u16(GROUND_ID).str('Backpack').u8(8).u8(0).u8(1).u16(GROUND_ID); break;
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
      case 0x82:
        if (payload.length === 10 && payload.readUInt16LE(1) === 0xffff) useCarriedItem(payload);
        else useWorldItem(payload);
        break;
      case 0x78:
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
      case 0x69: walker.stop(); break;
      case 0x65: walker.request('north'); break;
      case 0x66: walker.request('east'); break;
      case 0x67: walker.request('south'); break;
      case 0x68: walker.request('west'); break;
      case 0x97: send(new FrameWriter().u8(0xab).u8(0)); break;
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
      case 0x7c:
        if (process.env.TV_LAYOUT_FIXTURES === '1') send(new FrameWriter().u8(0x7c));
        break;
      case 0x80:
        if (process.env.TV_LAYOUT_FIXTURES === '1') send(new FrameWriter().u8(0x7f));
        break;
      case 0x88:
        if (lootFixture && nested && payload[1] === corpseId) openLoot(corpseId,false);
        break;
      case 0x87:
        if (lootFixture && payload[1] === corpseId) {
          corpseId = null; send(new FrameWriter().u8(0x6f).u8(payload[1])); break;
        }
        if (process.env.TV_LAYOUT_FIXTURES === '1') send(new FrameWriter().u8(0x6f).u8(payload[1]));
        break;
      case 0x96: { // say → echo back as creature speech
        // payload: opcode, U8 type, string text
        const len = payload[2] | (payload[3] << 8);
        let text = payload.subarray(4, 4 + len).toString('latin1');
        if (text === 'fixture diagnostics warning') {
          send(new FrameWriter().u8(0xfe)); break;
        }
        if (text === 'fixture loot' || text === 'fixture loot full') {
          lootFixture = true;
          contents.splice(0,contents.length,{id:stackId,count:5},{id:foodId,count:1},{id:bagId,count:1});
          lootLimit = text === 'fixture loot full' ? 1 : Infinity;
          accepted = 0;
          send(new FrameWriter().u8(0x78).u8(3).u16(bagId));
          if (!worldFixture) placeWorldFixture(false);
          break;
        }
        if (text === 'fixture loot damage' && lootFixture) {
          send(new FrameWriter().u8(0xa0).u16(75).u16(150).u16(350).u32(0).u16(1).u8(0)
            .u16(30).u16(30).u8(0).u8(0).u8(100)); break;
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
          fixtureWindow(corpseWindow, 'Mock corpse', [foodId, bagId]);
          break;
        }
        if (text === 'fixture world use' || text === 'fixture world pickup') {
          placeWorldFixture(text === 'fixture world pickup');
          break;
        }
        if (text === 'fixture drop session' || text === 'fixture refuse game reconnect' || text === 'fixture refuse reconnect') {
          if (text === 'fixture refuse game reconnect') refuseGame.add(account);
          if (text === 'fixture refuse reconnect') refusedLoginAttempts.set(account, account === 46803 ? 3 : 1);
          if (account === 46810) queueReconnect.add(account);
          socket.end();
          break;
        }
        if (text === 'fixture target loss') simulateTargetLoss = true;
        if (layoutFixture(text)) break;
        const w = new FrameWriter();
        w.u8(0xaa).str('Trinity').u8(0x01).pos(player.x, player.y, player.z).str(text);
        send(w);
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

loginServer.listen(LOGIN_PORT, '127.0.0.1', () => {
  console.log(`mock OT login server on 127.0.0.1:${LOGIN_PORT}`);
});
gameServer.listen(GAME_PORT, '127.0.0.1', () => {
  console.log(`mock OT game server on 127.0.0.1:${GAME_PORT}`);
});
