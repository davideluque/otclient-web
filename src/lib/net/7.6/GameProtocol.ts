import { damageAttacker } from '../common/damageText';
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
  EffectsProtocol,
  VipProtocol,
  TextWindowProtocol,
  InventoryProtocol,
  TradeProtocol,
  ChatChannelInfo,
} from '../common/types';
import {
  buildLoginPacket,
  buildGameLoginPacket,
  parseLoginResponse,
  isLoginError,
  readGameLoginRefusal,
} from './loginProtocol';
import { buildInvitePacket, buildJoinPacket, buildRevokeInvitationPacket, buildPassLeadershipPacket, buildLeavePacket } from './partyProtocol';
import { parseSkull, parseShield } from './creatureMarkers';
import { isPositionVisible, parseMapDescription, parsePosition, parseItem, parseTileSlot, parseCreature, parseFloorStream, parseTileAdd, parseTileTransform, parseTileReplace, parseWorldLight } from './mapParser';
import { buildMovePacket, buildTurnPacket, buildAutoWalkPacket, buildStopAutoWalkPacket } from './movementProtocol';
import { spellMana } from './spellMana';
import { parsePlayerStats, parsePlayerSkills, parsePlayerIcons, parseSelfAppear, parseCancelWalk } from './playerProtocol';
import { parseVipState, parseVipLogin, parseVipLogout } from './vipProtocol';
import { parseTextWindow, parseHouseWindow } from './textWindowProtocol';
import { parseInventorySet, parseInventoryClear } from './inventoryProtocol';
import { parseTradeOffer } from './tradeProtocol';
import { groundUseStack, hotkeySource, buildLookAtPacket, buildUseItemPacket, buildUseItemWithPacket, buildUpdateTextWindowPacket, buildUpdateHouseWindowPacket, buildLogoutPacket, buildAttackPacket, buildFightModesPacket, buildAddVipPacket, buildRemoveVipPacket, buildMoveThingPacket, buildPushPacket, buildRequestTradePacket, buildLookInTradePacket, buildAcceptTradePacket, buildCloseTradePacket, buildUseItemOnCreaturePacket, buildFollowPacket, buildRotateItemPacket, buildCancelMovePacket } from './actionsProtocol';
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
  parseCreatureMove,
  parseCreatureTurn,
  parseCreatureHealth,
  parseCreatureLight,
  parseCreatureSpeed,
  parseCreatureOutfit,
} from './creatureParser';
import {
  PUBLIC_CHANNELS,
  buildRequestChannels,
  isMoveRefusal,
  parseCreatureSpeak,
  parseTextMessage,
  parseChannelOpen,
  parseChannelClose,
  parseChannelList,
  parsePrivateChannelOpen,
  buildOpenChannelPacket,
  buildCloseChannelPacket, buildCreatePrivateChannelPacket,
  buildOpenPrivateChannelPacket,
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
  framing: 'plain',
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
  readonly effects: EffectsProtocol;
  readonly vip: VipProtocol;
  readonly textWindows: TextWindowProtocol;
  readonly inventory: InventoryProtocol;
  readonly trade: TradeProtocol;
  readonly outfits = { request: buildOutfitRequest, set: buildSetOutfit, parseWindow: parseOutfitWindow };
  readonly serverOpcodes: ServerOpcodes = ServerOp;
  readonly clientOpcodes: ClientOpcodes = ClientOp;

  registerWireSkips(dispatcher: PacketDispatcher, onChannelsRead?: (channels: ChatChannelInfo[]) => void): void {
    registerWireSkips(dispatcher, this, onChannelsRead);
  }

  constructor(config: Partial<ProtocolConfig> = {}) {
    this.config = { ...DEFAULT_76_CONFIG, ...config };

    if (this.config.useRSA) {
      // The 7.6 login packets have no RSA block; failing here prevents the
      // silent privacy leak where a caller asks for RSA and gets plaintext.
      throw new Error(
        'GameProtocol: useRSA: true is not supported by the 7.6 login packets — would silently send credentials in plaintext. Set useRSA: false.',
      );
    }
    if (this.config.framing !== 'plain') {
      // An encrypting codec needs the XTEA key inside the login packet,
      // which the 7.6 layout cannot carry: the server could never decrypt.
      throw new Error(
        `GameProtocol: framing '${this.config.framing}' is not supported by 7.6, which only speaks 'plain'.`,
      );
    }

    const { clientVersion, datSignature, sprSignature, picSignature } = this.config;
    const signatures = {
      dat: datSignature ?? 0,
      spr: sprSignature ?? 0,
      pic: picSignature ?? 0,
    };
    this.login = {
      accountKind: 'number',
      buildLoginRequest: (account, password) =>
        buildLoginPacket(account, password, clientVersion, signatures),
      buildGameLogin: (account, characterName, password) =>
        buildGameLoginPacket(account, characterName, password, clientVersion),
      parseLoginResponse,
          isLoginError,
      readGameLoginRefusal,
    };

    this.map = {
      // Tile::__addThing inserts at creatures.begin(), and the tile is sent from there.
      newCreature: 'first',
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
      // Jamera monster.h idRange(), distinct from players and NPCs.
      isMonsterId: (id) => (id >>> 28) === 4,
      isPlayerId: (id) => (id >>> 28) === 1,
      isNpcId: (id) => (id >>> 28) === 8,
      diagonalStepCost: () => 2,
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
      buildStopAutoWalk: buildStopAutoWalkPacket,
    };

    this.player = {
      spellMana,
      parseStats: parsePlayerStats,
      parseSkills: parsePlayerSkills,
      parseIcons: parsePlayerIcons,
      parseSelfAppear,
      parseCancelWalk,
    };

    this.vip = { parseState: parseVipState, parseLogin: parseVipLogin, parseLogout: parseVipLogout };
    this.textWindows = { parseTextWindow, parseHouseWindow };
    this.inventory = { parseSet: parseInventorySet, parseClear: parseInventoryClear };
    this.trade = { parseOffer: parseTradeOffer };

    this.actions = {
      buildLookAt: buildLookAtPacket,
      hotkeySource,
      buildUseItem: buildUseItemPacket,
      usesSentStack: false,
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
      buildPush: buildPushPacket,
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

    this.effects = {
      parseMagicEffect,
      parseAnimatedText,
      parseDistanceShot,
      parseCreatureSquare,
      puffEffectId: 3,
      // Creature::onGainExperience: TEXTCOLOR_WHITE_EXP (const76.h).
      experienceColor: 215,
    };

    this.chat = {
      publicChannels: PUBLIC_CHANNELS,
      // jamera enums.h / TFS const.h:1029-1031: CHANNEL_GUILD 0, CHANNEL_PRIVATE 0xFFFF.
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
