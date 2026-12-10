/**
 * Tibia 8.60 opcodes, as TFS 1.8 Downgrade 8.60 uses them for a plain
 * (non-OTC) client. Server opcodes cite the writer in protocolgame.cpp;
 * client opcodes the parsePacketOnDispatcher switch.
 */
import { ClientOp as ClientOp76, ServerOp as ServerOp76 } from '../7.6/opcodes';

export const ClientOp = {
  ...ClientOp76,
  RequestChannels: 0x97,
  OpenChannel: 0x98,
  CloseChannel: 0x99,
  OpenPrivateChannel: 0x9a,
  // parseEnableSharedPartyExperience :3242 (dispatched at :1968)
  EnableSharedPartyExperience: 0xa8,
  RequestQuestLog: 0xf0,
  RequestQuestLine: 0xf1,
} as const;

export const ServerOp = {
  ...ServerOp76,
  // onConnect :1384 — first, unencrypted game-socket frame.
  GameChallenge: 0x1f,
  // login :793 — waiting list: String message, U8 retry seconds, then close.
  LoginQueue: 0x16,
  // sendFYIBox :4663
  FYIBox: 0x15,
  // NPC trade: sendShop :4064, sendSaleItemList :4140, sendCloseShop :4133.
  // Not named ShopOpen/ShopGoods/ShopClose: those select the Jamera shop UI,
  // whose wire layout differs.
  NpcShopOpen: 0x7a,
  NpcShopGoods: 0x7b,
  NpcShopClose: 0x7c,
  // sendCreatureWalkthrough :3512
  CreatureWalkthrough: 0x92,
  // sendTutorial :3601, sendAddMarker :3609 (Lua only, ungated)
  Tutorial: 0xdc,
  MinimapMark: 0xdd,
  // data/scripts character_titles.lua:124-147 (GM /addtitle only)
  CharacterTitles: 0xda,
  // data prey_system.lua:825-831 — reaches plain clients during combat.
  PreyTimeLeft: 0xe7,
} as const;
