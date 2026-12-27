import type { PacketDispatcher } from '../../common/PacketDispatcher';
import type {
  ActionsProtocol, CharacterStoreProtocol, ChatChannelInfo, ChatProtocol, ChoiceWindowProtocol, CreatureProtocol, EffectsProtocol, GameProtocol as GameProtocolSpec, LoginProtocol, MapProtocol,
  PlayerProtocol, ProtocolConfig, QuestProtocol, ShopProtocol, TextWindowProtocol,
} from '../../common/types';
import { GameProtocol } from '../GameProtocol';
import { buildSayToNpcPacket, isMoveRefusal } from '../chatProtocol';
import { createMapReaders } from '../mapParser';
import { characterStore, parseCharacterStore } from './characterStoreProtocol';
import { buildChoiceAnswer, parseChoiceWindow } from './choiceWindowProtocol';
import { useCoins } from './coins';
import { parseCreature, parseCreatureOutfit } from './creatureParser';
import { parseLoginResponse } from './loginProtocol';
import { CanaryClientOp, CanaryServerOp } from './opcodes';
import { parseOutfitWindow } from './outfitProtocol';
import { parsePlayerStats } from './playerProtocol';
import { buildRequestQuest, buildRequestQuestLog, parseQuestLog, parseQuestMissions } from './questProtocol';
import { classifyRefusal } from './refusals';
import { parseShopGoods } from './shopProtocol';
import { manaOf } from '../../common/spellMana';
import { spells } from './spells';
import { parseTextWindow } from './textWindowProtocol';

const { parseMapDescription, ...mapReaders } = createMapReaders(parseCreature);
/** Refusals this server words in its own way. */
const OWN_MOVE_REFUSALS = new Set(['Too far away.', 'Destination is out of reach.']);
/** Player::playerFirstID, Monster::monsterAutoID and Npc::npcAutoID. */
const FIRST_PLAYER = 0x10000000, FIRST_MONSTER = 0x50000001, FIRST_NPC = 0x80000000;

/**
 * Canary with Ardora's changes, for its 8.60 clients: the 8.60 protocol, with
 * other layouts for the packets below and with question windows, quests and a
 * store for what a player chose.
 * The layouts are described in docs/ardora/canary-profile.md of the server.
 */
export class CanaryGameProtocol extends GameProtocol {
  override readonly serverOpcodes = CanaryServerOp;
  override readonly clientOpcodes = CanaryClientOp;
  declare readonly login: LoginProtocol;
  declare readonly actions: ActionsProtocol;
  declare readonly map: MapProtocol;
  declare readonly creature: CreatureProtocol;
  declare readonly player: PlayerProtocol;
  declare readonly shop: ShopProtocol;
  declare readonly textWindows: TextWindowProtocol;
  declare readonly chat: ChatProtocol;
  declare readonly effects: EffectsProtocol;
  declare readonly outfits: GameProtocolSpec['outfits'];
  readonly choiceWindows: ChoiceWindowProtocol = { parse: parseChoiceWindow, buildAnswer: buildChoiceAnswer };
  readonly characterStore: CharacterStoreProtocol = characterStore;
  readonly quests: QuestProtocol = {
    buildRequestLog: buildRequestQuestLog,
    buildRequestQuest,
    parseLog: parseQuestLog,
    parseQuest: parseQuestMissions,
  };

  constructor(config: Partial<ProtocolConfig> = {}) {
    super({ pingRequest: CanaryClientOp.AskPing, ...config });
    // `declare` makes no field, so what the 8.60 protocol made is still here.
    this.login = { ...this.login, parseLoginResponse, classifyRefusal };
    this.map = { ...this.map, ...mapReaders, parseDescription: parseMapDescription };
    this.creature = {
      ...this.creature,
      isPlayerId: (id) => id >= FIRST_PLAYER && id < FIRST_MONSTER,
      isMonsterId: (id) => id >= FIRST_MONSTER && id < FIRST_NPC,
      isNpcId: (id) => id >= FIRST_NPC,
      diagonalStepCost: () => 3,
      stepBeatMs: 50,
      parseOutfit: parseCreatureOutfit,
    };
    this.player = { ...this.player, secureSparesPlayers: true, parseStats: parsePlayerStats, spellMana: manaOf(spells) };
    this.actions = { ...this.actions, useOnItself: useCoins };
    this.shop = { ...this.shop, parseGoods: parseShopGoods };
    this.textWindows = { ...this.textWindows, parseTextWindow };
    // Its mark on bodies the player may loot is for newer clients only. The white
    // number of the experience (TEXTCOLOR_WHITE_EXP) tells a kill without a target.
    this.effects = { ...this.effects, lootableEffectId: undefined, experienceColor: 215 };
    this.outfits = { ...this.outfits, parseWindow: parseOutfitWindow };
    this.chat = {
      ...this.chat,
      buildSayToNpc: buildSayToNpcPacket,
      isMoveRefusal: (kind, text) => isMoveRefusal(kind, text) || kind === 'statusSmall' && OWN_MOVE_REFUSALS.has(text),
    };
  }

  override registerWireSkips(dispatcher: PacketDispatcher, onChannelsRead?: (channels: ChatChannelInfo[]) => void): void {
    super.registerWireSkips(dispatcher, onChannelsRead);
    dispatcher.on(CanaryServerOp.PlayerStats, (p) => { parsePlayerStats(p); });
    dispatcher.on(CanaryServerOp.ShopGoods, (p) => { parseShopGoods(p); });
    dispatcher.on(CanaryServerOp.CharacterStore, (p) => { parseCharacterStore(p); });
    dispatcher.on(CanaryServerOp.ChoiceWindow, (p) => { parseChoiceWindow(p); });
    dispatcher.on(CanaryServerOp.QuestLog, (p) => { parseQuestLog(p); });
    dispatcher.on(CanaryServerOp.QuestMissions, (p) => { parseQuestMissions(p); });
  }
}
