import type { DiscoverProtocol } from '../../discover/state';
import type { FragsProtocol } from '../../frags/state';
import type { LootListProtocol } from '../../loot/lootList';
import type { NpcHearing } from '../../npcEarshot';
import type { InputPacket } from './InputPacket';
import type { OutputPacket } from './OutputPacket';
import type { PacketDispatcher } from './PacketDispatcher';
import type { FrameMode } from './frameCodec';
import type { XteaKey } from './xtea';
import type { RefusalKind } from './reconnect';

// ─── Shape types (data shapes exchanged with callers) ──────────────────────

export interface CharacterInfo {
  name: string;
  worldName: string;
  worldIp: string;
  worldPort: number;
}

export interface LoginResponse {
  motd?: string;
  characters: CharacterInfo[];
  premiumDays: number;
}

export interface LoginError {
  message: string;
}

export interface MapTileItem {
  id: number;
  count?: number;
}

export interface CreatureMarkers {
  /** 'Black' exists from 8.x on (TFS Skulls_t SKULL_BLACK). */
  skull?: 'Yellow' | 'Green' | 'White' | 'Red' | 'Black';
  /** 'Another party': in a party, but not in the player's. Only some servers say it. */
  shield?: 'Inviting you' | 'Invited' | 'Member' | 'Leader' | 'Another party';
  /**
   * Shared-experience state on a party shield; 8.x only (TFS PartyShields_t
   * *_SHAREDEXP / *_NOSHAREDEXP[_BLINK]). Absent while the leader has it off.
   * 'Active': experience is being shared. 'Inactive': the leader turned it
   * on but it is not working. 'Ineligible': inactive, and this member is
   * one reason why (the real client blinks that shield).
   */
  sharedExp?: 'Active' | 'Inactive' | 'Ineligible';
  /** In the player's own guild; 8.x only. Said when the creature comes into view. */
  guildmate?: boolean;
}

export interface CreatureMarkerUpdate {
  creatureId: number;
  markers: CreatureMarkers;
}

export interface MapCreature extends CreatureMarkers {
  forgottenId?: number;
  id: number;
  name: string;
  health: number;
  direction: number;
  outfit: {
    lookType: number;
    head: number;
    body: number;
    legs: number;
    feet: number;
    /** Item client id for creatures that look like an item (lookType 0). */
    lookTypeEx?: number;
    /** Addon bitmask (8.x+); absent on versions without addons. */
    addons?: number;
    /** Mount lookType (8.x+ servers that send it); 0 = unmounted. */
    mount?: number;
  };
  lightLevel: number;
  lightColor: number;
  speed: number;
  /**
   * Whether the viewer may walk through this creature (8.x+ creature
   * block's trailing byte). Absent on versions that do not send it.
   */
  walkthrough?: boolean;
}

/** One entry in a tile's wire-ordered stack. */
export type MapThing =
  | { kind: 'item'; item: MapTileItem }
  | { kind: 'creature'; creature: MapCreature };

/** The change a 0x6B tile-transform applies to the thing at a stack position. */
export type TileTransform =
  | { kind: 'item'; item: MapTileItem }
  | { kind: 'turn'; creatureId: number; direction: number }
  /** A full creature re-description at that stack position (8.x+). */
  | { kind: 'creature'; creature: MapCreature };

/** Ambient light: the server's day/night cycle. */
export interface WorldLight {
  level: number;
  color: number;
}

export interface MapTile {
  x: number;
  y: number;
  z: number;
  /**
   * The stack in SERVER order — ground, top items, creatures, down
   * items (otserv Tile::__getIndexOfThing). Wire stack positions in
   * 0x6B/0x6C/0x6D index into this array directly; mutate it only
   * through GameWorld's stack helpers, which keep the views below in
   * sync.
   */
  things: MapThing[];
  /** Derived view of things — items in stack order. Do not mutate. */
  items: MapTileItem[];
  /** Derived view of things — creatures in stack order. Do not mutate. */
  creatures: MapCreature[];
}

export interface CreatureMoveEvent {
  type: 'move';
  creatureId: number;
  fromX: number;
  fromY: number;
  fromZ: number;
  fromStack: number;
  toX: number;
  toY: number;
  toZ: number;
}

export interface CreatureTurnEvent {
  type: 'turn';
  creatureId: number;
  direction: number;
}

export interface CreatureHealthEvent {
  type: 'health';
  creatureId: number;
  healthPercent: number;
}

export interface CreatureLightEvent {
  type: 'light';
  creatureId: number;
  lightLevel: number;
  lightColor: number;
}

export interface CreatureSpeedEvent {
  type: 'speed';
  creatureId: number;
  speed: number;
}

export interface CreatureOutfitEvent {
  type: 'outfit';
  creatureId: number;
  lookType: number;
  head: number;
  body: number;
  legs: number;
  feet: number;
  /** Item client id when lookType is 0 (creature looks like an item). */
  lookTypeEx?: number;
  /** See MapCreature.outfit.addons. */
  addons?: number;
  /** See MapCreature.outfit.mount. */
  mount?: number;
}

export type CreatureEvent =
  | CreatureMoveEvent
  | CreatureTurnEvent
  | CreatureHealthEvent
  | CreatureLightEvent
  | CreatureSpeedEvent
  | CreatureOutfitEvent;

/**
 * What a creature-speak line is, independent of any protocol version's
 * wire numbering. Each version's chat parser maps its speak classes to
 * these, and its builders map them back (7.6: net/7.6/chatProtocol.ts,
 * 8.60: net/8.6/chatProtocol.ts). `unknown` is a class the version's
 * table does not name.
 */
export type SpeakKind =
  | 'say'
  | 'whisper'
  | 'yell'
  | 'privateFrom'
  | 'privateTo'
  | 'privateRed'
  | 'channel'
  | 'channelRed'
  | 'channelOrange'
  | 'channelRedAnonymous'
  | 'ruleViolationChannel'
  | 'ruleViolationAnswer'
  | 'ruleViolationContinue'
  | 'broadcast'
  | 'monsterSay'
  | 'monsterYell'
  | 'unknown';

/**
 * What a server text message (status line / console / event) is,
 * independent of wire numbering; see SpeakKind.
 */
export type TextMessageKind =
  | 'consoleYellow'
  | 'consoleLightBlue'
  | 'consoleOrange'
  | 'consoleBlue'
  | 'consoleRed'
  | 'warning'
  | 'eventAdvance'
  | 'eventDefault'
  | 'statusDefault'
  | 'statusSmall'
  | 'infoDescription'
  | 'unknown';

export interface ChatMessage {
  /** Client-side only. Where to reply from the preview, even after the tab was closed. */
  replyTo?: ChatChannelInfo & { privateWith?: string };
  senderName: string;
  level?: number;
  messageType: SpeakKind;
  text: string;
  position?: { x: number; y: number; z: number };
  channelId?: number;
  timestamp: number;
  /**
   * Client-side only. `false` keeps the line in the chat history but out of
   * the left-hand glance preview and the unread counts: it was already shown
   * elsewhere on screen (see chat/serverTextRouting.ts).
   */
  inPreview?: boolean;
  /** Client-side only. An NPC said it: words in {brackets} are its keywords. */
  fromNpc?: boolean;
  /** Client-side only. The player's own words, come back from the server: news to nobody. */
  own?: boolean;
  /** Client-side only. Own words with an NPC close enough to hear them: the NPCs tab shows them too. */
  toNpc?: boolean;
  /** Client-side only. Counts up as the lines arrive, to put several tabs in one order: many share a timestamp. */
  order?: number;
  /** A monster's own sounds: beside it on the map, in no chat tab (#899). */
  onMapOnly?: boolean;
  /** Said to this player alone, as an NPC answers where the server keeps such talk private. */
  toPlayer?: boolean;
  /** Client-side only. The server tells the player something; nobody is talking. */
  system?: boolean;
  /** Client-side only. Important words of the server that stand only in the chat: the chat button counts them. */
  announcement?: boolean;
}

export interface ChatChannelInfo {
  id: number;
  name: string;
}


// ─── Configuration ─────────────────────────────────────────────────────────

export interface ProtocolConfig {
  /** Protocol version, e.g. 760 for OT 7.6. */
  version: number;
  /** Value sent in the login packet's client-version field. May differ from version (e.g. jamera expects 761). */
  clientVersion: number;
  /**
   * Whether the login packets' credential block is RSA-encrypted (7.7+).
   * The version's login builders apply it with `rsaEncrypt` from
   * common/rsa.ts. OT 7.6 has no RSA, so its protocol rejects `true`.
   */
  useRSA: boolean;
  /**
   * Public modulus for `useRSA`. Defaults to otservRsaModulus(), the
   * well-known OpenTibia key; servers with a rotated key override it.
   */
  rsaModulus?: bigint;
  /**
   * Transport framing for both login and game sockets (see frameCodec.ts).
   * `plain` is OT 7.6. `xtea-checksum` (8.3+) adds an Adler-32 to every
   * frame and, once GameClient has sent the packet carrying the XTEA key,
   * encrypts every later frame in both directions.
   */
  framing: FrameMode;
  /**
   * The game server speaks first with a login challenge (8.x+: opcode 0x1F,
   * timestamp + random byte) that the game-login packet must echo.
   * GameClient then waits for that frame (read by
   * `login.readGameChallenge`) before sending the game login.
   */
  gameChallenge?: boolean;
  /**
   * Treat the game connection as dead after this long without a single byte.
   * Only for servers that ping on a schedule. Undefined: wait for the socket
   * to close.
   */
  silenceTimeoutMs?: number;
  /**
   * Client opcode that asks the server for a ping. Only for servers that
   * answer it at once with `serverOpcodes.Ping` and also send that opcode by
   * themselves every 5 seconds or more (common/serverPing.ts).
   */
  pingRequest?: number;
  /**
   * U32 signatures for Tibia.dat / Tibia.spr / Tibia.pic that 7.6 servers
   * may validate against the client's claimed asset versions. Defaults to
   * zeros — jamera and some forks ignore them. Real values should be
   * plumbed in from the asset loaders.
   */
  datSignature?: number;
  sprSignature?: number;
  picSignature?: number;
}

// ─── Sub-protocol interfaces ───────────────────────────────────────────────

export interface LoginQueue {
  message: string;
  seconds: number;
}

/** The game server's login challenge (see ProtocolConfig.gameChallenge). */
export interface GameChallenge {
  timestamp: number;
  random: number;
}

/**
 * What identifies an account at login: a numeric id ('number', 7.6 era) or a
 * name ('name', later versions). The wire encoding is up to the protocol.
 */
export type AccountKind = 'number' | 'name';

export interface LoginProtocol {
  readonly accountKind: AccountKind;
  /** Consume a game-login queue response, leaving other packets untouched. */
  readQueue?(packet: InputPacket): LoginQueue | null;
  /**
   * `xteaKey` is the session key the socket switches to right after this
   * packet is sent; it is set exactly when `config.framing` encrypts, and a
   * version that encrypts must carry it inside the packet (in the RSA block).
   */
  buildLoginRequest(account: string, password: string, xteaKey?: XteaKey): OutputPacket;
  /**
   * `xteaKey`: as for buildLoginRequest. `challenge` is set exactly when
   * `config.gameChallenge` is: the value read from the server's first frame.
   */
  buildGameLogin(
    account: string,
    characterName: string,
    password: string,
    xteaKey?: XteaKey,
    challenge?: GameChallenge,
  ): OutputPacket;
  /**
   * Read the game server's login challenge from its first frame, or return
   * null when the frame is not one. Required when `config.gameChallenge`.
   */
  readGameChallenge?(packet: InputPacket): GameChallenge | null;
  parseLoginResponse(packet: InputPacket): LoginResponse | LoginError;
  isLoginError(response: LoginResponse | LoginError): response is LoginError;
  /**
   * Consume a refusal from the first game frame and return the server's
   * reason. Returns null and leaves the packet untouched for anything else.
   */
  readGameLoginRefusal(packet: InputPacket): string | null;
  /** Whether an automatic reconnect may try again after this refusal text. Absent: every refusal is 'final'. */
  classifyRefusal?(message: string): RefusalKind;
  /** How long a 'blocked' refusal lasts, for a server whose text does not say it. */
  readonly blockMinutes?: number;
}

export interface MapProtocol {
  /**
   * Where the server counts a creature that steps onto an occupied tile:
   * before the creatures already there, or after them. Stack positions
   * name the wrong creature when this differs from the server.
   */
  readonly newCreature: 'first' | 'last';
  isPositionVisible(viewer: WirePosition, position: WirePosition): boolean;
  /**
   * Consume the 5-byte position prefix `(U16 x, U16 y, U8 z)` that the
   * server prepends to the initial map description (opcode 0x64). Movement
   * updates (opcodes 0x65–0x68) do not carry this prefix — only call this
   * for the initial frame.
   */
  parsePosition(packet: InputPacket): { x: number; y: number; z: number };

  /**
   * Parse one wire item (U16 client ID + count byte when the .dat flags
   * the type as stackable/splash/fluid).
   */
  parseItem(packet: InputPacket): MapTileItem;

  /**
   * Parse the things of one non-empty tile slot into `tile`, consuming
   * the trailing skip marker. Returns the marker's carried skip count.
   */
  parseTileSlot(packet: InputPacket, tile: MapTile): number;

  /**
   * Parse the payload of a tile-add (after the position): one thing, an
   * item or a creature (marker included), and its stack position where
   * the version sends one.
   */
  parseTileAdd(packet: InputPacket): { thing: MapThing; stackPos?: number };

  /**
   * Parse the payload of a tile-transform (after the position): the stack
   * position and either a replacement item or a creature turn.
   */
  parseTileTransform(packet: InputPacket): { stackPos: number; change: TileTransform };

  /**
   * Parse the payload of a whole-tile replace (after the position) into a
   * tile at `pos`, or null when the payload is the empty-tile marker.
   */
  parseTileReplace(packet: InputPacket, pos: WirePosition): MapTile | null;

  /** Parse an ambient-light (0x82) payload. */
  parseWorldLight(packet: InputPacket): WorldLight;

  /**
   * Parse one creature block — the payload following a 0x61 (known) or
   * 0x62 (unknown) thing marker; the marker itself must already be
   * consumed. `isNew` is the 0x62 form (removeKnown ID + name).
   */
  parseCreature(packet: InputPacket, isNew: boolean): MapCreature;

  /**
   * Parse the floor blocks of a floor-change frame (0xBE/0xBF): floors
   * written back-to-back with one shared skip counter, each shifted by
   * its perspective offset. Consumes exactly width×height cells per
   * floor — floor-change frames continue with more opcodes after.
   */
  parseFloorStream(
    packet: InputPacket,
    startX: number, startY: number,
    floors: ReadonlyArray<{ z: number; offset: number }>,
    width: number, height: number,
  ): MapTile[];

  /**
   * Parse a rectangular map region across all currently-visible floors,
   * based on `playerZ` (the server sends 8 layers above ground or 5
   * layers underground). A single skip counter carries tiles across
   * floor boundaries — do not call this once per floor.
   */
  parseDescription(
    packet: InputPacket,
    startX: number,
    startY: number,
    endX: number,
    endY: number,
    playerZ: number,
  ): MapTile[];
}

export interface CreatureProtocol {
  parseSkull(packet: InputPacket): CreatureMarkerUpdate;
  parseShield(packet: InputPacket): CreatureMarkerUpdate;
  isMonsterId(id: number): boolean;
  /** True for another human player's id (not a monster or NPC). */
  isPlayerId(id: number): boolean;
  /** True for an NPC's id, the creatures that answer spoken phrases. */
  isNpcId(id: number): boolean;
  /** How many straight steps' time the server charges this creature for a diagonal one (lastStepCost). */
  diagonalStepCost(id: number): number;
  /** The server rounds a step's time up to a multiple of this. Absent: it does not round. */
  readonly stepBeatMs?: number;
  parseMove(packet: InputPacket): CreatureMoveEvent;
  parseTurn(packet: InputPacket): CreatureTurnEvent;
  parseHealth(packet: InputPacket): CreatureHealthEvent;
  parseLight(packet: InputPacket): CreatureLightEvent;
  parseSpeed(packet: InputPacket): CreatureSpeedEvent;
  parseOutfit(packet: InputPacket): CreatureOutfitEvent;
}

/**
 * Walk direction used by movement packets. The four cardinal values remain
 * compatible with lib/player's facing Direction; 4–7 are NE, SE, SW, NW.
 * Diagonals are walk-only, never a facing: creature sprites still face
 * east/west during a diagonal step.
 */
export type WalkDirection = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;

/** A world coordinate as carried on the wire (U16 x, U16 y, U8 z). */
export interface WirePosition {
  x: number;
  y: number;
  z: number;
}

/**
 * Party management. Every builder takes the other player's creature id;
 * `buildJoin` takes the id of the player who invited you (the leader).
 */
export interface PartyProtocol {
  buildInvite(playerId: number): OutputPacket;
  buildJoin(leaderId: number): OutputPacket;
  buildRevokeInvitation(playerId: number): OutputPacket;
  buildPassLeadership(playerId: number): OutputPacket;
  buildLeave(): OutputPacket;
  /**
   * Leader-only shared-experience switch. Optional: protocols without it
   * (7.6) leave it undefined and the UI offers no toggle.
   */
  buildSetSharedExperience?(enabled: boolean): OutputPacket;
}

/** What using an item on itself does now. `label` is null when it does nothing; `plain`: an ordinary use does it too. */
export interface UseOnItself { label: string | null; plain: boolean }

export interface ActionsProtocol {
  /** Finds an item by kind anywhere on the character, including closed bags. */
  hotkeySource(thingId: number, subType: number): { position: WirePosition; thingId: number; stackPos: number };
  /** 0x8C — ask the server to describe the thing at a position. */
  buildLookAt(pos: WirePosition, spriteId: number, stackPos: number): OutputPacket;
  /** 0x82 — use the item at a position (ladders, doors, sewer grates...). */
  buildUseItem(pos: WirePosition, spriteId: number, stackPos: number, index?: number): OutputPacket;
  /** 0x14 — clean logout; the server saves the character and closes. */
  buildLogout(): OutputPacket;
  /** 0xA0 fight/chase/secure modes (fight: 1=off 2=bal 3=def). */
  buildFightModes(fightMode: 1 | 2 | 3, chase: boolean, secure: boolean): OutputPacket;
  /** 0xDC add a player to the VIP list by name. */
  buildAddVip(name: string): OutputPacket;
  /** 0xDD remove a VIP by guid (from the 0xD2 state entry). */
  buildRemoveVip(guid: number): OutputPacket;
  /** 0xA1 — set the attacked creature; id 0 stops attacking. */
  buildAttack(creatureId: number): OutputPacket;
  /** 0xA2 — follow a creature; the server drops the attack target. 0 stops following. */
  buildFollow(creatureId: number): OutputPacket;
  /** 0x85 — rotate the item at a position (only Rotatable items). */
  buildRotateItem(pos: WirePosition, spriteId: number, stackPos: number): OutputPacket;
  /** 0xBE — cancel attack, follow and the current walk. */
  buildCancelMove(): OutputPacket;
  /**
   * ThrowItem — move a thing between map tiles, open containers, and
   * equipment slots (see virtualPosition.ts for the carried-thing
   * addressing). `count` is the amount moved for stackables, 1
   * otherwise. The server silently drops the packet when `to` equals
   * `from` byte-for-byte.
   */
  buildMoveThing(from: WirePosition, spriteId: number, fromStackPos: number, to: WirePosition, count: number): OutputPacket;
  buildPush(from: WirePosition, stackPos: number, to: WirePosition): OutputPacket;
  /**
   * UseItemEx — use `from` on `to` (rope, shovel, runes). Both ends are
   * full pos + spriteId + stackpos triples; either may be a virtual
   * container/inventory position (virtualPosition.ts).
   */
  buildUseItemWith(from: WirePosition, fromSpriteId: number, fromStackPos: number, to: WirePosition, toSpriteId: number, toStackPos: number): OutputPacket;
  /** Use `from` on a creature by id (Battle list). The 7.6 server refuses players. */
  buildUseItemOnCreature(from: WirePosition, spriteId: number, fromStackPos: number, creatureId: number): OutputPacket;
  /** Items this server wants used on themselves with buildUseItemWith, such as coins; null for every other item. */
  useOnItself?(itemId: number, count: number): UseOnItself | null;
  /** Use takes the thing at the stack position sent, whatever lies above it. */
  readonly usesSentStack: boolean;
  /** The map item the server's ground Use picks; `hasScript` says which
   *  bottom objects carry a server action (unknown = only unambiguous stacks). */
  groundUseStack(tile: MapTile, orderOf: (id: number) => number, hasScript?: (id: number) => boolean): number | null;
  /** Offer an item to a visible player. */
  buildRequestTrade(from: WirePosition, spriteId: number, stackPos: number, playerId: number): OutputPacket;
  /** Inspect an item in either side of the active trade. */
  buildLookInTrade(counterOffer: boolean, index: number): OutputPacket;
  /** Accept the currently displayed pair of offers. */
  buildAcceptTrade(): OutputPacket;
  /** Cancel the active trade. */
  buildCloseTrade(): OutputPacket;
  /** Save a writable book/document window. */
  buildUpdateTextWindow(windowId: number, text: string): OutputPacket;
  /** Save a house guest/subowner/door access list. */
  buildUpdateHouseWindow(listId: number, windowId: number, text: string): OutputPacket;
}

/** One open container window, as described by a 0x6E. */
export interface ContainerOpenEvent {
  /** Window id 0–15; the server reuses it in every follow-up packet. */
  containerId: number;
  /** Client id of the container item itself (bag, corpse, depot…). */
  containerItemId: number;
  name: string;
  capacity: number;
  field?: boolean;
  /** True when it lies inside another container. An 8.60 server says so of the floor too: ContainerManager tells them apart. */
  hasParent: boolean;
  /** Slot order as sent: slot 0 first (most recently added). */
  items: MapTileItem[];
}

/** One NPC shop catalog entry (S->C 0x7A). */
export interface ShopItem {
  /** Server-side item id — echoed back verbatim in buy/sell requests. */
  serverId: number;
  /** Client sprite id (Item::items[id].clientId) — rendering only. */
  clientId: number;
  /** Rune charges / fluid type / 0; must be echoed in requests. */
  subType: number;
  name: string;
  /** Hundredths of an ounce per unit, where the protocol sends it (8.60). */
  weight?: number;
  /** Gold per unit; 0 = not buyable. */
  buyPrice: number;
  /** Gold per unit; 0 = not sellable. */
  sellPrice: number;
}

export interface ShopOpenEvent {
  /** Whose shop it is, or null when the protocol does not say (8.60). */
  npcName: string | null;
  items: ShopItem[];
}

export interface ShopGoodsEvent {
  /** Total gold the player carries. */
  money: number;
  /** Owned counts of the catalog's sellable items (by server item id). */
  items: Array<{ serverId: number; count: number }>;
}

/**
 * NPC shop window (opcodes 0x7A-0x7C): part of 8.60, and an extension of the
 * Jamera 7.6 server with its own layout (docs/protocol/npc-shop.md). Fully separate from player trade 0x7D-0x7F.
 */
export interface ShopProtocol {
  /** 0x7A — the focused npc opened its shop window. */
  parseOpen(packet: InputPacket): ShopOpenEvent;
  /** 0x7B — money + sellable holdings; also sent after each transaction. */
  parseGoods(packet: InputPacket): ShopGoodsEvent;
  /** C->S 0x7A — buy `amount` (1..100) of a catalog entry. */
  buildBuy(serverId: number, subType: number, amount: number): OutputPacket;
  /** C->S 0x7B — sell `amount` (1..100) of a catalog entry. */
  buildSell(serverId: number, subType: number, amount: number): OutputPacket;
  /** C->S 0x7C — dismiss the window; the server clears the session silently. */
  buildClose(): OutputPacket;
}

export interface ContainersProtocol {
  /** 0x6E — a container window opened (or was re-described in place). */
  parseOpen(packet: InputPacket): ContainerOpenEvent;
  /** 0x6F — the server closed a window; returns the container id. */
  parseClose(packet: InputPacket): number;
  /** 0x70 — item added. No slot on the wire: it goes in at slot 0. */
  parseAddItem(packet: InputPacket): { containerId: number; item: MapTileItem };
  /** 0x71 — the item at a slot was replaced. */
  parseUpdateItem(packet: InputPacket): { containerId: number; slot: number; item: MapTileItem };
  /** 0x72 — the item at a slot was removed. */
  parseRemoveItem(packet: InputPacket): { containerId: number; slot: number };
  /** 0x87 — ask the server to close a container window. */
  buildClose(containerId: number): OutputPacket;
  /** 0x88 — ask for the parent container, re-using the same window id. */
  buildUp(containerId: number): OutputPacket;
}

export interface PlayerStats {
  health: number;
  maxHealth: number;
  capacity: number;
  experience: number;
  level: number;
  levelPercent: number;
  mana: number;
  maxMana: number;
  magicLevel: number;
  magicLevelPercent: number;
  soul: number;
}

export interface SkillValue {
  level: number;
  percent: number;
}

/** The seven 7.6 skills, in 0xA1 wire order. */
export interface PlayerSkills {
  fist: SkillValue;
  club: SkillValue;
  sword: SkillValue;
  axe: SkillValue;
  distance: SkillValue;
  shielding: SkillValue;
  fishing: SkillValue;
}

/** Server text message (status line / event feedback). */
export interface TextMessageEvent {
  cannotUse?: boolean;
  /** The server counted the item just used. No number for an uncountable item. */
  itemUse?: { name: string; left?: number };
  /** Time explicitly given by a server restart warning. */
  restartSeconds?: number;
  messageClass: TextMessageKind;
  text: string;
}

export interface VipStateEvent {
  guid: number;
  name: string;
  online: boolean;
}
export interface VipLoginEvent {
  guid: number;
}
export interface VipLogoutEvent {
  guid: number;
}
export interface VipProtocol {
  parseState(packet: InputPacket): VipStateEvent;
  parseLogin(packet: InputPacket): VipLoginEvent;
  parseLogout(packet: InputPacket): VipLogoutEvent;
}

export interface TextWindowEvent {
  windowId: number;
  itemId: number;
  maxLength: number;
  text: string;
  writer: string;
}
export interface HouseWindowEvent {
  listId: number;
  windowId: number;
  text: string;
}
export interface TextWindowProtocol {
  parseTextWindow(packet: InputPacket): TextWindowEvent;
  parseHouseWindow(packet: InputPacket): HouseWindowEvent;
}

export interface InventorySetEvent {
  slot: number;
  item: MapTileItem;
}
export interface InventoryClearEvent {
  slot: number;
}
export interface InventoryProtocol {
  parseSet(packet: InputPacket): InventorySetEvent;
  parseClear(packet: InputPacket): InventoryClearEvent;
}

export interface TradeOfferEvent {
  name: string;
  items: MapTileItem[];
}
export interface TradeProtocol {
  /** Parse either trade-offer packet (own or counter). */
  parseOffer(packet: InputPacket): TradeOfferEvent;
}

export interface PlayerProtocol {
  /** Parse a self-appear payload: the player's own creature id. */
  parseSelfAppear(packet: InputPacket): { creatureId: number };
  /** Parse a cancel-walk payload: the server-side facing direction. */
  parseCancelWalk(packet: InputPacket): { direction: number };
  /** Parse a condition-icons payload into a bitmask (U8 in 7.6, U16 in 8.6). */
  parseIcons(packet: InputPacket): number;
  /** Parse a 0xA0 player-stats payload. */
  parseStats(packet: InputPacket): PlayerStats;
  /** Parse a 0xA1 player-skills payload. */
  parseSkills(packet: InputPacket): PlayerSkills;
  /**
   * Consume a cancel-target payload. Absent where the packet is the bare
   * opcode (7.6); 8.x appends a U32.
   */
  parseCancelTarget?(packet: InputPacket): void;
  /** Mana a spell costs on this version's server; spells of unknown or varying cost are absent. */
  readonly spellMana?: Readonly<Record<string, number>>;
  /**
   * A strike spell goes to the creature under attack when there is one, and only otherwise to the
   * tile in front (8.x). Absent: always the tile in front.
   */
  readonly strikesFollowTarget?: boolean;
  /** With secure mode on, spells and runes pass by every player who did not attack first. Absent: they hit everybody. */
  readonly secureSparesPlayers?: boolean;
}

/** A one-shot effect (spell hit, poof, teleport flash) at a position. */
export interface MagicEffectEvent {
  x: number;
  y: number;
  z: number;
  /** 1-based .dat effect id: the ThingType is dat.effects[effectId - 1]. */
  effectId: number;
}

/** Floating on-screen text (damage/heal numbers, exp) at a position. */
export interface AnimatedTextEvent {
  x: number;
  y: number;
  z: number;
  /** Index into the 216-color Tibia palette (see tibiaColorToHex). */
  color: number;
  text: string;
}

/** A projectile (arrow, rune flare) flying between two positions. */
export interface DistanceShotEvent {
  fromX: number;
  fromY: number;
  fromZ: number;
  toX: number;
  toY: number;
  toZ: number;
  /** 1-based .dat missile id: the ThingType is dat.missiles[missileId - 1]. */
  missileId: number;
}

/** A colored square flashed around a creature (0 = black: attack target). */
export interface CreatureSquareEvent {
  creatureId: number;
  /** Index into the 216-color Tibia palette. */
  color: number;
}

export interface EffectsProtocol {
  /** Parse a 0x83 magic-effect payload. */
  parseMagicEffect(packet: InputPacket): MagicEffectEvent;
  /** Parse a 0x84 animated-text payload. */
  parseAnimatedText(packet: InputPacket): AnimatedTextEvent;
  /** Parse a 0x85 distance-shot payload. */
  parseDistanceShot(packet: InputPacket): DistanceShotEvent;
  /** Parse a 0x86 creature-square payload. */
  parseCreatureSquare(packet: InputPacket): CreatureSquareEvent;
  /** The puff of smoke over whoever cannot do that now. */
  readonly puffEffectId: number;
  /** Effect played on a fallen body that holds something, only for those who may loot it. Absent when the server has none. */
  readonly lootableEffectId?: number;
  /** Colour of the number over whoever earns experience. Absent when nothing needs it. */
  readonly experienceColor?: number;
}

export interface MovementProtocol {
  buildTurn(direction: 0 | 1 | 2 | 3): OutputPacket;
  /** Build the client→server packet for one step in `direction`. */
  buildMove(direction: WalkDirection): OutputPacket;
  /**
   * Build the autowalk packet for a whole route (tap-to-walk). The
   * server walks the steps on its own, confirming each one exactly
   * like manual moves. Directions are first-step-first.
   */
  buildAutoWalk(route: WalkDirection[]): OutputPacket;
  /** Drops the rest of the route; the server may still take one step. */
  buildStopAutoWalk(): OutputPacket;
}

export interface ChatProtocol {
  /**
   * Server channels the client shows as tabs from login and joins with
   * buildOpenChannel (the client-local Default tab comes first). Empty
   * when the player picks every channel from the channel list.
   */
  readonly publicChannels: readonly ChatChannelInfo[];
  /** A new connection takes the character out of every channel: one asked for again and not answered is not open to it. */
  readonly leavesChannelsOnConnect?: boolean;
  /** The guild channel's server id (0 on 7.6 and 8.60); the client gives it its own tab id. */
  readonly guildChannelId: number;
  /** The list entry that creates a private chat channel instead of joining one. */
  readonly newPrivateChannelId: number;
  /** Ask for the channel list; the server answers with ChannelsDialog. */
  buildRequestChannels(): OutputPacket;
  /** Join a channel; the server answers with ChannelOpen. */
  buildOpenChannel(channelId: number): OutputPacket;
  /** Leave a channel; the server does not answer. */
  buildCloseChannel(channelId: number): OutputPacket;
  /**
   * Create the player's own private chat channel (the list's 0xFFFF
   * entry); the server answers with PrivateChannelCreate.
   */
  buildCreatePrivateChannel(): OutputPacket;
  /** Start a private conversation; the server answers with PrivateChannelOpen. */
  buildOpenPrivateChannel(name: string): OutputPacket;
  /** ChannelsDialog: the channels this player may join. */
  parseChannelList(packet: InputPacket): ChatChannelInfo[];
  /** PrivateChannelOpen: the other player's name. */
  parsePrivateChannelOpen(packet: InputPacket): string;
  /** Small server status messages include action refusals. */
  isMoveRefusal(messageClass: TextMessageKind, text: string): boolean;
  /** The attacker a damage message names, as the server describes it; null for any other message. */
  damageAttacker(messageClass: TextMessageKind, text: string): string | null;
  parseSpeak(packet: InputPacket): ChatMessage;
  parseTextMessage(packet: InputPacket): TextMessageEvent;
  parseChannelOpen(packet: InputPacket): ChatChannelInfo;
  parseChannelClose(packet: InputPacket): number;
  buildSay(text: string): OutputPacket;
  /** Speech to the NPCs around, on servers whose NPCs stop listening to what is said aloud once they are greeted. */
  buildSayToNpc?(text: string): OutputPacket;
  /** Ends every talk with an NPC. A server can keep one open while the connection changes, and then no greeting gets an answer. */
  buildCloseNpcTalk?(): OutputPacket;
  /** How far NPCs hear, where it is not as on the 7.6 server. */
  npcHears?: NpcHearing;
  buildChannelMessage(channelId: number, text: string): OutputPacket;
  buildPrivateMessage(recipientName: string, text: string): OutputPacket;
  buildWhisper(text: string): OutputPacket;
  buildYell(text: string): OutputPacket;
}

// Server→client opcode values. Names are stable across versions; numeric
// values vary, so callers should reference these by name via the protocol.
export interface ServerOpcodes {
  readonly LoginError: number;
  readonly LoginMotd: number;
  readonly LoginCharacterList: number;
  readonly SelfAppear: number;
  readonly GMActions: number;
  /** Reason string before the server closes the game socket, at login or as a kick. */
  readonly GameLoginRefusal: number;
  /** Login queue frame on the game socket; absent on protocols without one. */
  readonly LoginQueue?: number;
  readonly Ping: number;
  readonly ReloginWindow: number;
  readonly MapDescription: number;
  readonly MoveNorth: number;
  readonly MoveEast: number;
  readonly MoveSouth: number;
  readonly MoveWest: number;
  readonly TileUpdate: number;
  readonly TileAddThing: number;
  readonly TileTransformThing: number;
  readonly TileRemoveThing: number;
  readonly InventorySet: number;
  readonly InventoryClear: number;
  readonly CreatureMove: number;
  readonly CreatureSquare: number;
  readonly CreatureHealth: number;
  readonly CreatureLight: number;
  readonly CreatureOutfit: number;
  readonly OutfitWindow: number;
  readonly CreatureSpeed: number;
  readonly CreatureSkull: number;
  readonly CreatureShield: number;
  readonly ContainerOpen: number;
  readonly ContainerClose: number;
  readonly ContainerAddItem: number;
  readonly ContainerUpdateItem: number;
  readonly ContainerRemoveItem: number;
  readonly ShopOpen?: number;
  readonly ShopGoods?: number;
  readonly ShopClose?: number;
  readonly ChoiceWindow?: number;
  readonly QuestLog?: number;
  readonly QuestMissions?: number;
  readonly TradeRequest: number;
  readonly TradeRequestAck: number;
  readonly TradeClose: number;
  readonly TextWindow: number;
  readonly HouseWindow: number;
  readonly WorldLight: number;
  readonly PlayerStats: number;
  readonly PlayerSkills: number;
  readonly Icons: number;
  readonly VipState: number;
  readonly VipLogin: number;
  readonly VipLogout: number;
  readonly CancelTarget: number;
  readonly TextMessage: number;
  readonly CancelWalk: number;
  readonly FloorChangeUp: number;
  readonly FloorChangeDown: number;
  readonly CreatureSpeak: number;
  readonly ChannelsDialog: number;
  readonly ChannelOpen: number;
  readonly PrivateChannelOpen: number;
  readonly RuleViolationsChannel: number;
  readonly RuleViolationRemove: number;
  readonly RuleViolationCancel: number;
  readonly RuleViolationLock: number;
  readonly PrivateChannelCreate: number;
  readonly ChannelClose: number;
  readonly MagicEffect: number;
  readonly AnimatedText: number;
  readonly DistanceShot: number;
}

export interface ClientOpcodes {
  readonly UseItem: number;
  readonly UseItemWith: number;
  readonly UseItemOnCreature: number;
  readonly LookAt: number;
  readonly Attack: number;
  readonly LoginServerRequest: number;
  readonly GameServerRequest: number;
  readonly Logout: number;
  readonly Ping: number;
  readonly AutoWalk: number;
  readonly SetFightModes: number;
  readonly AddVip: number;
  readonly RemoveVip: number;
  readonly MoveNorth: number;
  readonly MoveEast: number;
  readonly MoveSouth: number;
  readonly MoveWest: number;
  readonly StopAutoWalk: number;
  readonly MoveNorthEast: number;
  readonly MoveSouthEast: number;
  readonly MoveSouthWest: number;
  readonly MoveNorthWest: number;
  readonly TurnNorth: number;
  readonly TurnEast: number;
  readonly TurnSouth: number;
  readonly TurnWest: number;
  readonly Say: number;
  readonly RequestTrade: number;
  readonly LookInTrade: number;
  readonly AcceptTrade: number;
  readonly CloseTrade: number;
  readonly UpdateTextWindow: number;
  readonly UpdateHouseWindow: number;
}

// ─── Top-level protocol ────────────────────────────────────────────────────

/**
 * The version-agnostic surface for one OT protocol implementation.
 * Callers (GameClient, GameWorld, ChatManager, ChatUI) receive a GameProtocol
 * instance via constructor injection rather than importing version-specific
 * parser/builder functions directly.
 */
export type PlayerOutfit = MapCreature['outfit'];
export interface OutfitChoice {
  lookType: number;
  name: string;
  /** Bits of the addons the player may wear with it. */
  addons: number;
}
export interface OutfitWindow {
  canApply: boolean;
  current: PlayerOutfit;
  choices: OutfitChoice[];
}
/** One line of a question window: what it says and the number that answers it. */
export interface ChoiceOption {
  id: number;
  text: string;
}
/** A question the server asks in a window with buttons and, sometimes, a list. */
export interface ChoiceWindow {
  windowId: number;
  title: string;
  text: string;
  buttons: ChoiceOption[];
  choices: ChoiceOption[];
  /** The buttons that Escape and Enter press. */
  escapeButton: number;
  enterButton: number;
  /** The button after which the server logs the character out, such as going to bed. */
  logoutButton?: number;
}
export interface ChoiceWindowProtocol {
  parse(packet: InputPacket): ChoiceWindow;
  /** `choice`: the number of the chosen line, 0 when the window has none. */
  buildAnswer(windowId: number, button: number, choice: number): OutputPacket;
}

export interface QuestInfo {
  id: number;
  name: string;
  completed: boolean;
}
export interface QuestMissions {
  questId: number;
  missions: Array<{ name: string; description: string }>;
}
export interface QuestProtocol {
  buildRequestLog(): OutputPacket;
  buildRequestQuest(questId: number): OutputPacket;
  parseLog(packet: InputPacket): QuestInfo[];
  parseQuest(packet: InputPacket): QuestMissions;
}

/** The server tells how many of each thing the character carries, closed bags too. */
export interface CarriedItemsProtocol {
  buildRequest(): OutputPacket;
  /** 'offer': it can be asked. Amounts by the number of the item; null: it cannot say right now. Undefined: another message. */
  parse(text: string): 'offer' | { amounts: ReadonlyMap<number, number> | null } | undefined;
}

export interface GameProtocol {
  readonly discover?: DiscoverProtocol;
  readonly frags?: FragsProtocol;
  /** Its messages come along with the answer to `lootNearby`'s question. */
  readonly carriedItems?: CarriedItemsProtocol;
  readonly lootList?: LootListProtocol;
  /** Ask to see the loose things on a tile. The server chooses the window. */
  readonly browseField?: (position: WirePosition) => OutputPacket;
  /** Can ask about nearby loot. Only a positive reply enables it for this login. */
  readonly lootNearby?: {
    readonly opcode: number;
    buildQuery(): OutputPacket;
    parseReply(packet: InputPacket, also?: (text: string) => void): boolean;
    buildLoot(): OutputPacket;
  };
  /** Question windows; absent on servers that never ask one. */
  readonly choiceWindows?: ChoiceWindowProtocol;
  /** The quest log; absent on servers without one. */
  readonly quests?: QuestProtocol;
  readonly outfits: {
    request(): OutputPacket;
    set(choice: PlayerOutfit): OutputPacket;
    parseWindow(p: InputPacket): OutfitWindow;
  };

  readonly config: ProtocolConfig;
  readonly login: LoginProtocol;
  readonly map: MapProtocol;
  readonly creature: CreatureProtocol;
  readonly chat: ChatProtocol;
  readonly movement: MovementProtocol;
  readonly player: PlayerProtocol;
  readonly actions: ActionsProtocol;
  readonly party: PartyProtocol;
  readonly containers: ContainersProtocol;
  /** NPC shop window; canonical 7.6 has none. */
  readonly shop?: ShopProtocol;
  readonly effects: EffectsProtocol;
  readonly vip: VipProtocol;
  readonly textWindows: TextWindowProtocol;
  readonly inventory: InventoryProtocol;
  readonly trade: TradeProtocol;
  readonly serverOpcodes: ServerOpcodes;
  readonly clientOpcodes: ClientOpcodes;
  /**
   * Register baseline consumers for every server opcode the client does not
   * act on, so one unhandled opcode cannot drop the rest of its frame. Call
   * BEFORE stateful consumers: PacketDispatcher.on is last-write-wins.
   */
  registerWireSkips(dispatcher: PacketDispatcher, onChannelsRead?: (channels: ChatChannelInfo[]) => void): void;
}
