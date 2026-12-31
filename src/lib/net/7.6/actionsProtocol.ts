import { OutputPacket } from '../common/OutputPacket';
import type { MapTile, WirePosition } from '../common/types';
import { ClientOp } from './opcodes';

/**
 * 7.6 world-interaction packets, layouts verified against the server's
 * parseLookAt / parseUseItem / parseThrow (protocol76.cpp):
 *   LookAt    0x8C: pos(5) + U16 spriteId + U8 stackpos
 *   UseItem   0x82: pos(5) + U16 spriteId + U8 stackpos + U8 index
 *   ThrowItem 0x78: pos(5) + U16 spriteId + U8 stackpos + pos(5) + U8 count
 */
export function buildLookAtPacket(pos: WirePosition, spriteId: number, stackPos: number): OutputPacket {
  const out = new OutputPacket();
  out.addU8(ClientOp.LookAt);
  out.addPosition(pos.x, pos.y, pos.z);
  out.addU16(spriteId);
  out.addU8(stackPos);
  return out;
}

export function hotkeySource(thingId: number, subType: number) {
  return { position: { x: 0xffff, y: 0, z: 0 }, thingId, stackPos: subType };
}

export function buildUseItemPacket(pos: WirePosition, spriteId: number, stackPos: number, index = 0): OutputPacket {
  const out = new OutputPacket();
  out.addU8(ClientOp.UseItem);
  out.addPosition(pos.x, pos.y, pos.z);
  out.addU16(spriteId);
  out.addU8(stackPos);
  out.addU8(index);
  return out;
}

/**
 * 0x78 — move a thing. From/to may be map tiles or the virtual
 * container/inventory positions (virtualPosition.ts). The server's
 * parseThrow drops the packet outright when `to` equals `from`.
 */
export function buildMoveThingPacket(
  from: WirePosition,
  spriteId: number,
  fromStackPos: number,
  to: WirePosition,
  count: number,
): OutputPacket {
  const out = new OutputPacket();
  out.addU8(ClientOp.ThrowItem);
  out.addPosition(from.x, from.y, from.z);
  out.addU16(spriteId);
  out.addU8(fromStackPos);
  out.addPosition(to.x, to.y, to.z);
  out.addU8(count);
  return out;
}

export function buildPushPacket(from: WirePosition, stackPos: number, to: WirePosition): OutputPacket {
  return buildMoveThingPacket(from, 0x63, stackPos, to, 1);
}

/**
 * 0x83 — use `from` on `to` (rope on a rope spot, shovel on a stone
 * pile, rune on a creature's tile). Layout per the server's
 * parseUseItemEx (protocol76.cpp:1182): both ends carry the full
 * pos + spriteId + stackpos triple, and either may be a virtual
 * container/inventory position (virtualPosition.ts).
 */
export function buildUseItemWithPacket(
  from: WirePosition,
  fromSpriteId: number,
  fromStackPos: number,
  to: WirePosition,
  toSpriteId: number,
  toStackPos: number,
): OutputPacket {
  const out = new OutputPacket();
  out.addU8(ClientOp.UseItemWith);
  out.addPosition(from.x, from.y, from.z);
  out.addU16(fromSpriteId);
  out.addU8(fromStackPos);
  out.addPosition(to.x, to.y, to.z);
  out.addU16(toSpriteId);
  out.addU8(toStackPos);
  return out;
}

/**
 * UseItemOnCreature (the "battle window" use) — 0x84, from the server's
 * parseBattleWindow (protocol76.cpp:1194): source pos + spriteId +
 * stackpos, then the u32 creature id. The server refuses players
 * (RET_DIRECTPLAYERSHOOT) and anything beyond 7x5 tiles.
 */
export function buildUseItemOnCreaturePacket(
  from: WirePosition,
  spriteId: number,
  fromStackPos: number,
  creatureId: number,
): OutputPacket {
  const out = new OutputPacket();
  out.addU8(ClientOp.UseItemOnCreature);
  out.addPosition(from.x, from.y, from.z);
  out.addU16(spriteId);
  out.addU8(fromStackPos);
  out.addU32(creatureId);
  return out;
}

/** Game::internalGetThing(STACKPOS_USEITEM) ignores the stackpos the client
 * sends. It takes the top topOrder-2 object (ladder, sign, bush) when that
 * object has a server action, else the first down item, else the last top
 * item. With `hasScript` (the client's copy of which ids carry an action)
 * this mirrors that choice. Without it the scripted check is unknown, so a
 * source is offered only when both paths agree. */
export function groundUseStack(tile: MapTile, orderOf: (id: number) => number,
  hasScript?: (id: number) => boolean): number | null {
  let scriptedCandidate: number | null = null;
  let lastTop: number | null = null;
  let down: number | null = null;
  for (let i = 0; i < tile.things.length; i++) {
    const thing = tile.things[i];
    if (thing.kind !== 'item') continue;
    const order = orderOf(thing.item.id);
    if (order >= 4) {
      down = i;
      break;
    }
    if (order > 0) lastTop = i;
    if (order === 2) scriptedCandidate = i;
  }
  if (hasScript && scriptedCandidate !== null) {
    const thing = tile.things[scriptedCandidate];
    if (thing.kind === 'item' && hasScript(thing.item.id)) return scriptedCandidate;
  }
  // Protocol76::GetTileDescription sends at most ten entries. A down
  // item hidden beyond a full top section can displace the visible top.
  if (down === null && tile.things.length >= 10) return null;
  const candidate = down ?? lastTop;
  if (hasScript) return candidate;
  return scriptedCandidate !== null && scriptedCandidate !== candidate ? null : candidate;
}

/** 0x7D — offer one addressed item to a visible player. */
export function buildRequestTradePacket(
  from: WirePosition,
  spriteId: number,
  stackPos: number,
  playerId: number,
): OutputPacket {
  const out = new OutputPacket();
  out.addU8(ClientOp.RequestTrade);
  out.addPosition(from.x, from.y, from.z);
  out.addU16(spriteId);
  out.addU8(stackPos);
  out.addU32(playerId);
  return out;
}

/** 0x7E — inspect one flattened offer item (0 is the root item). */
export function buildLookInTradePacket(counterOffer: boolean, index: number): OutputPacket {
  const out = new OutputPacket();
  out.addU8(ClientOp.LookInTrade);
  out.addU8(counterOffer ? 1 : 0);
  out.addU8(index);
  return out;
}

export function buildAcceptTradePacket(): OutputPacket {
  const out = new OutputPacket();
  out.addU8(ClientOp.AcceptTrade);
  return out;
}

export function buildCloseTradePacket(): OutputPacket {
  const out = new OutputPacket();
  out.addU8(ClientOp.CloseTrade);
  return out;
}

/** 0x89 — submit text for the server-issued writable-item window id. */
export function buildUpdateTextWindowPacket(windowId: number, text: string): OutputPacket {
  const out = new OutputPacket();
  out.addU8(ClientOp.UpdateTextWindow);
  out.addU32(windowId);
  out.addString(text);
  return out;
}

/** 0x8A — submit a house access list. Jamera uses listId 0 on the wire. */
export function buildUpdateHouseWindowPacket(
  listId: number,
  windowId: number,
  text: string,
): OutputPacket {
  const out = new OutputPacket();
  out.addU8(ClientOp.UpdateHouseWindow);
  out.addU8(listId);
  out.addU32(windowId);
  out.addString(text);
  return out;
}

/** 0x14 — request a clean logout; the server saves and closes. */
export function buildLogoutPacket(): OutputPacket {
  const out = new OutputPacket();
  out.addU8(ClientOp.Logout);
  return out;
}

/** 0xA1 — set the attacked creature; id 0 stops attacking. */
export function buildAttackPacket(creatureId: number): OutputPacket {
  const out = new OutputPacket();
  out.addU8(ClientOp.Attack);
  out.addU32(creatureId);
  return out;
}

/**
 * 0xA2 — follow a creature (parseFollow: U32 id); id 0 stops following.
 * The server's playerFollowCreature clears the attacked creature first,
 * so following and attacking are mutually exclusive.
 */
export function buildFollowPacket(creatureId: number): OutputPacket {
  const out = new OutputPacket();
  out.addU8(ClientOp.Follow);
  out.addU32(creatureId);
  return out;
}

/** 0x85 — rotate an item (parseRotateItem: pos(5) + U16 spriteId + U8 stackpos). */
export function buildRotateItemPacket(pos: WirePosition, spriteId: number, stackPos: number): OutputPacket {
  const out = new OutputPacket();
  out.addU8(ClientOp.RotateItem);
  out.addPosition(pos.x, pos.y, pos.z);
  out.addU16(spriteId);
  out.addU8(stackPos);
  return out;
}

/**
 * 0xBE — cancel move (parseCancelMove, no payload): the server clears the
 * attacked creature and the followed creature and stops the walk.
 */
export function buildCancelMovePacket(): OutputPacket {
  const out = new OutputPacket();
  out.addU8(ClientOp.CancelMove);
  return out;
}

/**
 * 0xA0 — set fight/chase/secure modes. Wire bytes per the server's
 * parseFightModes: fight 1=offensive 2=balanced 3=defensive; chase
 * 0=stand 1=follow; secure 1=on (no attacking players).
 */
export function buildFightModesPacket(
  fightMode: 1 | 2 | 3,
  chase: boolean,
  secure: boolean,
): OutputPacket {
  const out = new OutputPacket();
  out.addU8(ClientOp.SetFightModes);
  out.addU8(fightMode);
  out.addU8(chase ? 1 : 0);
  out.addU8(secure ? 1 : 0);
  return out;
}

/** 0xDC — add a player to the VIP list by name. */
export function buildAddVipPacket(name: string): OutputPacket {
  const out = new OutputPacket();
  out.addU8(ClientOp.AddVip);
  out.addString(name);
  return out;
}

/** 0xDD — remove a VIP by guid. */
export function buildRemoveVipPacket(guid: number): OutputPacket {
  const out = new OutputPacket();
  out.addU8(ClientOp.RemoveVip);
  out.addU32(guid);
  return out;
}
