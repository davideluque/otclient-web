import type { PacketDispatcher } from '../common/PacketDispatcher';
import { registerWireSkips } from './wireSkips';
import { buildOutfitRequest, buildSetOutfit, parseOutfitWindow } from './outfitProtocol';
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
  PartyProtocol,
  ContainersProtocol,
  ShopProtocol,
  EffectsProtocol,
  VipProtocol,
  TextWindowProtocol,
  InventoryProtocol,
  TradeProtocol,
} from '../common/types';
import {
  buildLoginPacket,
  buildGameLoginPacket,
  parseLoginResponse,
  readQueue,
  isLoginError,
  readGameLoginRefusal,
} from './loginProtocol';
import { buildInvitePacket, buildJoinPacket, buildRevokeInvitationPacket, buildPassLeadershipPacket, buildLeavePacket } from './partyProtocol';
import { parseSkull, parseShield } from './creatureMarkers';
import { isPositionVisible, parseMapDescription, parsePosition, parseItem, parseTileSlot, parseCreature, parseFloorStream } from './mapParser';
import { buildMovePacket, buildTurnPacket, buildAutoWalkPacket } from './movementProtocol';
import { parsePlayerStats, parsePlayerSkills, parsePlayerIcons } from './playerProtocol';
import { parseVipState, parseVipLogin, parseVipLogout } from './vipProtocol';
import { parseTextWindow, parseHouseWindow } from './textWindowProtocol';
import { parseInventorySet, parseInventoryClear } from './inventoryProtocol';
import { parseTradeOffer } from './tradeProtocol';
import { groundUseStack, buildLookAtPacket, buildUseItemPacket, buildUseItemWithPacket, buildUpdateTextWindowPacket, buildUpdateHouseWindowPacket, buildLogoutPacket, buildAttackPacket, buildFightModesPacket, buildAddVipPacket, buildRemoveVipPacket, buildMoveThingPacket, buildRequestTradePacket, buildLookInTradePacket, buildAcceptTradePacket, buildCloseTradePacket, buildUseItemOnCreaturePacket, buildFollowPacket, buildRotateItemPacket, buildCancelMovePacket } from './actionsProtocol';
import {
  parseContainerOpen,
  parseContainerClose,
  parseContainerAddItem,
  parseContainerUpdateItem,
  parseContainerRemoveItem,
  buildCloseContainerPacket,
  buildUpContainerPacket,
} from './containersProtocol';
import {
  parseShopOpen,
  parseShopGoods,
  buildShopBuyPacket,
  buildShopSellPacket,
  buildShopClosePacket,
} from './shopProtocol';
import {
  parseCreatureMove,
  parseCreatureTurn,
  parseCreatureHealth,
  parseCreatureLight,
  parseCreatureSpeed,
  parseCreatureOutfit,
} from './creatureParser';
import {
  buildRequestChannels,
  parseCreatureSpeak,
  parseTextMessage,
  parseChannelOpen,
  parseChannelClose,
  buildSayPacket,
  buildChannelMessagePacket,
  buildPrivateMessagePacket,
  buildWhisperPacket,
  buildYellPacket,
} from './chatProtocol';
import {
  parseMagicEffect,
  parseAnimatedText,
  parseDistanceShot,
  parseCreatureSquare,
} from './effectsProtocol';
import { ServerOp, ClientOp } from './opcodes';

/**
 * Default config for the canonical OT 7.6 protocol.
 *
 * 7.6 has no RSA and no XTEA — those came in later Tibia versions. Server
 * variants (e.g. jamera) override individual fields via the constructor:
 * jamera bumps `clientVersion` to 761 but stays on the no-encryption
 * defaults. File signatures default to zeros — real values should be
 * plumbed from the asset loaders once .dat/.spr/.pic load is wired up.
 */
export const DEFAULT_76_CONFIG: ProtocolConfig = {
  version: 760,
  clientVersion: 760,
  useRSA: false,
  useXTEA: false,
};

/**
 * OT 7.6 implementation of the version-agnostic GameProtocol contract.
 * Wraps the free parser/builder functions in this directory into a single
 * injectable object so callers (GameClient, GameWorld, ChatManager, ChatUI)
 * never import from 7.6/ directly.
 */
export class GameProtocol implements GameProtocolSpec {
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
  readonly shop: ShopProtocol;
  readonly effects: EffectsProtocol;
  readonly vip: VipProtocol;
  readonly textWindows: TextWindowProtocol;
  readonly inventory: InventoryProtocol;
  readonly trade: TradeProtocol;
  readonly outfits = { request: buildOutfitRequest, set: buildSetOutfit, parseWindow: parseOutfitWindow };
  readonly serverOpcodes: ServerOpcodes = ServerOp;
  readonly clientOpcodes: ClientOpcodes = ClientOp;

  registerWireSkips(dispatcher: PacketDispatcher, onChannelsRead?: () => void): void {
    registerWireSkips(dispatcher, this, onChannelsRead);
  }

  constructor(config: Partial<ProtocolConfig> = {}) {
    this.config = { ...DEFAULT_76_CONFIG, ...config };

    if (this.config.useRSA) {
      // RSA is not implemented yet; failing here prevents the silent
      // privacy leak where a caller asks for RSA and gets plaintext.
      throw new Error(
        'GameProtocol: useRSA: true is not yet implemented for 7.6 — would silently send credentials in plaintext. Set useRSA: false or wait for the RSA implementation.',
      );
    }

    const { clientVersion, datSignature, sprSignature, picSignature } = this.config;
    const signatures = {
      dat: datSignature ?? 0,
      spr: sprSignature ?? 0,
      pic: picSignature ?? 0,
    };
    this.login = {
      buildLoginRequest: (accountNumber, password) =>
        buildLoginPacket(accountNumber, password, clientVersion, signatures),
      buildGameLogin: (accountNumber, characterName, password) =>
        buildGameLoginPacket(accountNumber, characterName, password, clientVersion),
      parseLoginResponse,
      readQueue,
      isLoginError,
      readGameLoginRefusal,
    };

    this.map = {
      isPositionVisible,
      parsePosition,
      parseDescription: parseMapDescription,
      parseItem,
      parseTileSlot,
      parseCreature,
      parseFloorStream,
    };

    this.creature = {
      parseSkull,
      parseShield,
      // Jamera monster.h idRange(), distinct from players and NPCs.
      isMonsterId: (id) => (id >>> 28) === 4,
      isPlayerId: (id) => (id >>> 28) === 1,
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
      buildAutoWalk: buildAutoWalkPacket,
    };

    this.player = {
      parseStats: parsePlayerStats,
      parseSkills: parsePlayerSkills,
      parseIcons: parsePlayerIcons,
    };

    this.vip = { parseState: parseVipState, parseLogin: parseVipLogin, parseLogout: parseVipLogout };
    this.textWindows = { parseTextWindow, parseHouseWindow };
    this.inventory = { parseSet: parseInventorySet, parseClear: parseInventoryClear };
    this.trade = { parseOffer: parseTradeOffer };

    this.actions = {
      buildLookAt: buildLookAtPacket,
      buildUseItem: buildUseItemPacket,
      groundUseStack,
      buildUseItemWith: buildUseItemWithPacket,
      buildUseItemOnCreature: buildUseItemOnCreaturePacket,
      buildUpdateTextWindow: buildUpdateTextWindowPacket,
      buildUpdateHouseWindow: buildUpdateHouseWindowPacket,
      buildLogout: buildLogoutPacket,
      buildFightModes: buildFightModesPacket,
      buildAddVip: buildAddVipPacket,
      buildRemoveVip: buildRemoveVipPacket,
      buildAttack: buildAttackPacket,
      buildFollow: buildFollowPacket,
      buildRotateItem: buildRotateItemPacket,
      buildCancelMove: buildCancelMovePacket,
      buildMoveThing: buildMoveThingPacket,
      buildRequestTrade: buildRequestTradePacket,
      buildLookInTrade: buildLookInTradePacket,
      buildAcceptTrade: buildAcceptTradePacket,
      buildCloseTrade: buildCloseTradePacket,
    };

    this.party = {
      buildInvite: buildInvitePacket,
      buildJoin: buildJoinPacket,
      buildRevokeInvitation: buildRevokeInvitationPacket,
      buildPassLeadership: buildPassLeadershipPacket,
      buildLeave: buildLeavePacket,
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

    this.shop = {
      parseOpen: parseShopOpen,
      parseGoods: parseShopGoods,
      buildBuy: buildShopBuyPacket,
      buildSell: buildShopSellPacket,
      buildClose: buildShopClosePacket,
    };

    this.effects = {
      parseMagicEffect,
      parseAnimatedText,
      parseDistanceShot,
      parseCreatureSquare,
    };

    this.chat = {
      buildRequestChannels,
      // Protocol76::sendCancel uses MSG_STATUS_SMALL (const76.h).
      isMoveRefusal: (messageClass, text) => messageClass === 0x17 && [
        'You cannot put more objects in this container.', 'This object is too heavy.',
        'There is not enough room.', 'You cannot move this object.', 'You cannot pickup this object.',
        'Too far away.', 'Destination is out of reach.', 'There is no way.', 'This is impossible.',
      ].includes(text),
      parseSpeak: parseCreatureSpeak,
      parseTextMessage,
      parseChannelOpen,
      parseChannelClose,
      buildSay: buildSayPacket,
      buildChannelMessage: buildChannelMessagePacket,
      buildPrivateMessage: buildPrivateMessagePacket,
      buildWhisper: buildWhisperPacket,
      buildYell: buildYellPacket,
    };
  }
}
