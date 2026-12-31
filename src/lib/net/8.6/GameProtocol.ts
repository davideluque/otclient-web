import { damageAttacker } from '../common/damageText';
import type { PacketDispatcher } from '../common/PacketDispatcher';
import { otservRsaModulus } from '../common/rsa';
import type {
  GameProtocol as GameProtocolSpec,
  LoginProtocol,
  MapProtocol,
  CreatureProtocol,
  ChatProtocol,
  ServerOpcodes,
  ClientOpcodes,
  ProtocolConfig,
  MovementProtocol,
  PlayerProtocol,
  ActionsProtocol,
  ContainersProtocol,
  EffectsProtocol,
  VipProtocol,
  TextWindowProtocol,
  InventoryProtocol,
  TradeProtocol,
  PartyProtocol,
  ShopProtocol,
  ChatChannelInfo,
} from '../common/types';
// Layouts 8.60 shares with 7.6 are reused, not copied.
import { parseLoginResponse, isLoginError, readGameLoginRefusal } from '../7.6/loginProtocol';
import { isPositionVisible, parsePosition, parseItem, parseWorldLight } from '../7.6/mapParser';
import {
  parseCreatureMove,
  parseCreatureTurn,
  parseCreatureHealth,
  parseCreatureLight,
  parseCreatureSpeed,
} from '../7.6/creatureParser';
import { buildMovePacket, buildTurnPacket, buildAutoWalkPacket, buildStopAutoWalkPacket } from '../7.6/movementProtocol';
import { parsePlayerSkills, parseSelfAppear, parseCancelWalk } from '../7.6/playerProtocol';
import { parseVipState, parseVipLogin, parseVipLogout } from '../7.6/vipProtocol';
import { parseHouseWindow } from '../7.6/textWindowProtocol';
import { parseInventorySet, parseInventoryClear } from '../7.6/inventoryProtocol';
import { parseTradeOffer } from '../7.6/tradeProtocol';
import {
  groundUseStack, hotkeySource, buildLookAtPacket, buildUseItemPacket, buildUseItemWithPacket,
  buildUpdateTextWindowPacket, buildUpdateHouseWindowPacket, buildLogoutPacket, buildAttackPacket,
  buildFightModesPacket, buildAddVipPacket, buildRemoveVipPacket, buildMoveThingPacket, buildPushPacket,
  buildRequestTradePacket, buildLookInTradePacket, buildAcceptTradePacket, buildCloseTradePacket,
  buildFollowPacket, buildRotateItemPacket, buildCancelMovePacket, buildUseItemOnCreaturePacket,
} from '../7.6/actionsProtocol';
import {
  buildInvitePacket, buildJoinPacket, buildRevokeInvitationPacket, buildPassLeadershipPacket, buildLeavePacket,
} from '../7.6/partyProtocol';
import {
  parseContainerClose, parseContainerAddItem, parseContainerUpdateItem, parseContainerRemoveItem,
  buildCloseContainerPacket, buildUpContainerPacket,
} from '../7.6/containersProtocol';
import {
  parseChannelOpen, parseChannelClose, parseChannelList, parsePrivateChannelOpen, buildRequestChannels,
  buildOpenChannelPacket, buildCloseChannelPacket, buildCreatePrivateChannelPacket, buildOpenPrivateChannelPacket,
} from '../7.6/chatProtocol';
import { parseAnimatedText, parseCreatureSquare } from '../7.6/effectsProtocol';
// 8.60-specific.
import { buildLoginPacket, buildGameLoginPacket, classifyRefusal, LOGIN_BLOCK_MINUTES, readGameChallenge, readQueue } from './loginProtocol';
import { buildSetSharedExperiencePacket } from './partyProtocol';
import { parseCreature, parseCreatureOutfit, parseSkull, parseShield } from './creatureParser';
import {
  parseMapDescription, parseTileSlot, parseFloorStream, parseTileAdd, parseTileTransform, parseTileReplace,
} from './mapParser';
import { manaOf } from '../common/spellMana';
import { spells } from './spells';
import { parsePlayerStats, parsePlayerIcons, parseCancelTarget } from './playerProtocol';
import { browseField, parseContainerOpen } from './containersProtocol';
import { parseTextWindow } from './textWindowProtocol';
import { parseMagicEffect, parseDistanceShot } from './effectsProtocol';
import { buildOutfitRequest, buildSetOutfit, parseOutfitWindow } from './outfitProtocol';
import {
  PUBLIC_CHANNELS, parseCreatureSpeak, parseTextMessage, isMoveRefusal, buildSayPacket,
  buildChannelMessagePacket, buildPrivateMessagePacket, buildWhisperPacket, buildYellPacket,
} from './chatProtocol';
import {
  buildShopBuyPacket, buildShopClose, buildShopSellPacket, parseShopGoods, parseShopOpen,
} from './shopProtocol';
import { registerWireSkips } from './wireSkips';
import { carriedItems } from './carriedItems';
import { lootList } from './lootList';
import { discover } from './discover';
import { frags } from './frags';
import { lootNearby } from './lootNearby';
import { ServerOp, ClientOp } from './opcodes';

/**
 * Tibia 8.60 against TFS 1.8 Downgrade 8.60: RSA login blocks, XTEA +
 * Adler-32 framing on both sockets, and the game server's login challenge.
 * The server only accepts client version 860 (definitions.h:12-14).
 */
export const DEFAULT_86_CONFIG: ProtocolConfig = {
  version: 860,
  clientVersion: 860,
  useRSA: true,
  framing: 'xtea-checksum',
  gameChallenge: true,
  // Player::sendPing writes 0x1E every 5 s (player.cpp:2613): three missed pings.
  silenceTimeoutMs: 15_000,
};

export class GameProtocol implements GameProtocolSpec {
  readonly config: ProtocolConfig;
  readonly login: LoginProtocol;
  readonly map: MapProtocol;
  readonly creature: CreatureProtocol;
  readonly chat: ChatProtocol;
  readonly movement: MovementProtocol;
  readonly player: PlayerProtocol;
  readonly actions: ActionsProtocol;
  readonly containers: ContainersProtocol;
  readonly effects: EffectsProtocol;
  readonly vip: VipProtocol;
  readonly textWindows: TextWindowProtocol;
  readonly inventory: InventoryProtocol;
  readonly trade: TradeProtocol;
  readonly party: PartyProtocol;
  readonly shop: ShopProtocol;
  readonly lootNearby = lootNearby;
  readonly browseField = browseField;
  readonly discover = discover;
  readonly frags = frags;
  readonly carriedItems = carriedItems;
  readonly lootList = lootList;
  readonly outfits = { request: buildOutfitRequest, set: buildSetOutfit, parseWindow: parseOutfitWindow };
  readonly serverOpcodes: ServerOpcodes = ServerOp;
  readonly clientOpcodes: ClientOpcodes = ClientOp;

  registerWireSkips(dispatcher: PacketDispatcher, onChannelsRead?: (channels: ChatChannelInfo[]) => void): void {
    registerWireSkips(dispatcher, this, onChannelsRead);
  }

  constructor(config: Partial<ProtocolConfig> = {}) {
    this.config = { ...DEFAULT_86_CONFIG, ...config };
    if (!this.config.useRSA || this.config.framing !== 'xtea-checksum' || !this.config.gameChallenge) {
      throw new Error(
        'GameProtocol 8.6: needs useRSA, xtea-checksum framing and the game challenge; the server accepts nothing else.',
      );
    }

    const { clientVersion, datSignature, sprSignature, picSignature } = this.config;
    const modulus = this.config.rsaModulus ?? otservRsaModulus();
    const signatures = { dat: datSignature ?? 0, spr: sprSignature ?? 0, pic: picSignature ?? 0 };
    this.login = {
      accountKind: 'name',
      buildLoginRequest: (account, password, xteaKey) =>
        buildLoginPacket(account, password, xteaKey, clientVersion, modulus, signatures),
      buildGameLogin: (account, characterName, password, xteaKey, challenge) =>
        buildGameLoginPacket(account, characterName, password, xteaKey, challenge, clientVersion, modulus),
      readGameChallenge,
      readQueue,
      parseLoginResponse,
      isLoginError,
      readGameLoginRefusal,
      classifyRefusal,
      blockMinutes: LOGIN_BLOCK_MINUTES,
    };

    this.map = {
      // Tile::getClientStack sends creatures->rbegin() first: the oldest one.
      newCreature: 'last',
      isPositionVisible,
      parsePosition,
      parseDescription: parseMapDescription,
      parseItem,
      parseTileSlot,
      parseCreature,
      parseFloorStream,
      parseTileAdd,
      parseTileTransform,
      parseTileReplace,
      parseWorldLight,
    };

    this.creature = {
      parseSkull,
      parseShield,
      // Monster::monsterAutoID starts at 0x40000000, players at 0x10000000
      // and NPCs at 0x80000000 (monster.cpp:83, player.cpp:297, npc.cpp:26).
      isMonsterId: (id) => (id >>> 28) >= 4 && (id >>> 28) < 8,
      // Player::playerAutoID counts up from 0x10000000 (player.h:199), below
      // the monster range.
      isPlayerId: (id) => (id >>> 28) >= 1 && (id >>> 28) < 4,
      // Npc::npcAutoID counts up from 0x80000000 (npc.cpp:26).
      isNpcId: (id) => (id >>> 28) >= 8,
      // Creature::onCreatureMove (creature.cpp:515): 3, less 1 for players.
      diagonalStepCost: (id) => ((id >>> 28) >= 1 && (id >>> 28) < 4 ? 2 : 3),
      parseMove: parseCreatureMove,
      parseTurn: parseCreatureTurn,
      parseHealth: parseCreatureHealth,
      parseLight: parseCreatureLight,
      parseSpeed: parseCreatureSpeed,
      parseOutfit: parseCreatureOutfit,
    };

    this.movement = {
      buildMove: buildMovePacket,
      buildTurn: buildTurnPacket,
      // parseAutoWalk :2541 — same direction bytes as 7.6, no trailing bytes.
      buildAutoWalk: buildAutoWalkPacket,
      buildStopAutoWalk: buildStopAutoWalkPacket,
    };

    this.player = {
      spellMana: manaOf(spells),
      strikesFollowTarget: true,
      parseStats: parsePlayerStats,
      parseSkills: parsePlayerSkills,
      parseIcons: parsePlayerIcons,
      parseSelfAppear,
      parseCancelWalk,
      parseCancelTarget,
    };

    this.vip = { parseState: parseVipState, parseLogin: parseVipLogin, parseLogout: parseVipLogout };
    this.textWindows = { parseTextWindow, parseHouseWindow };
    this.inventory = { parseSet: parseInventorySet, parseClear: parseInventoryClear };
    this.trade = { parseOffer: parseTradeOffer };
    this.shop = {
      parseOpen: parseShopOpen, parseGoods: parseShopGoods,
      buildBuy: buildShopBuyPacket, buildSell: buildShopSellPacket, buildClose: buildShopClose,
    };

    // Client→server layouts match 7.6 (parsePacketOnDispatcher :1735-2124);
    // attack's and follow's extra sequence U32 is read only from Mehah
    // clients (:3062, :3073). UseWithCreature 0x84 :2761, RotateItem 0x85
    // :3155, Follow 0xA2 :3070, CancelMove 0xBE :1984 (no payload).
    this.actions = {
      buildLookAt: buildLookAtPacket,
      hotkeySource,
      buildUseItem: buildUseItemPacket,
      usesSentStack: true, // Tile::getUseItem
      groundUseStack,
      buildUseItemWith: buildUseItemWithPacket,
      buildUpdateTextWindow: buildUpdateTextWindowPacket,
      buildUpdateHouseWindow: buildUpdateHouseWindowPacket,
      buildLogout: buildLogoutPacket,
      buildFightModes: buildFightModesPacket,
      buildAddVip: buildAddVipPacket,
      buildRemoveVip: buildRemoveVipPacket,
      buildAttack: buildAttackPacket,
      buildMoveThing: buildMoveThingPacket,
      buildPush: buildPushPacket,
      buildRequestTrade: buildRequestTradePacket,
      buildLookInTrade: buildLookInTradePacket,
      buildAcceptTrade: buildAcceptTradePacket,
      buildCloseTrade: buildCloseTradePacket,
      buildFollow: buildFollowPacket,
      buildRotateItem: buildRotateItemPacket,
      buildCancelMove: buildCancelMovePacket,
      buildUseItemOnCreature: buildUseItemOnCreaturePacket,
    };

    // Same opcodes and U32-id payloads as 7.6: parseInviteToParty 0xA3
    // :3218, parseJoinParty 0xA4 :3224, parseRevokePartyInvite 0xA5 :3230,
    // parsePassPartyLeadership 0xA6 :3236; leave 0xA7 has no payload (:1964).
    // 0xA8 shared experience is new in 8.x (partyProtocol.ts).
    this.party = {
      buildInvite: buildInvitePacket,
      buildJoin: buildJoinPacket,
      buildRevokeInvitation: buildRevokeInvitationPacket,
      buildPassLeadership: buildPassLeadershipPacket,
      buildLeave: buildLeavePacket,
      buildSetSharedExperience: buildSetSharedExperiencePacket,
    };

    this.containers = {
      parseOpen: parseContainerOpen,
      parseClose: parseContainerClose,
      parseAddItem: parseContainerAddItem,
      parseUpdateItem: parseContainerUpdateItem,
      parseRemoveItem: parseContainerRemoveItem,
      buildClose: buildCloseContainerPacket,
      buildUp: buildUpContainerPacket,
    };

    this.effects = {
      parseMagicEffect, parseAnimatedText, parseDistanceShot, parseCreatureSquare, puffEffectId: 3,
      // CONST_ME_LOOT_HIGHLIGHT. Game::startLootHighlight sends it to the owner
      // and their party as the body falls; everyone sees it only after 10 s.
      lootableEffectId: 252,
    };

    this.chat = {
      publicChannels: PUBLIC_CHANNELS,
      // jamera enums.h / TFS const.h:1029-1031: CHANNEL_GUILD 0, CHANNEL_PRIVATE 0xFFFF.
      leavesChannelsOnConnect: true,
      guildChannelId: 0,
      newPrivateChannelId: 0xffff,
      buildRequestChannels,
      isMoveRefusal,
      damageAttacker,
      parseSpeak: parseCreatureSpeak,
      parseTextMessage,
      parseChannelOpen,
      parseChannelClose,
      parseChannelList,
      parsePrivateChannelOpen,
      buildOpenChannel: buildOpenChannelPacket,
      buildCloseChannel: buildCloseChannelPacket,
      buildCreatePrivateChannel: buildCreatePrivateChannelPacket,
      buildOpenPrivateChannel: buildOpenPrivateChannelPacket,
      buildSay: buildSayPacket,
      buildChannelMessage: buildChannelMessagePacket,
      buildPrivateMessage: buildPrivateMessagePacket,
      buildWhisper: buildWhisperPacket,
      buildYell: buildYellPacket,
    };
  }
}
