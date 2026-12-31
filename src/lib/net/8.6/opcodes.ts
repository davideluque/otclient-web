/**
 * Tibia 8.60 opcodes, as TFS 1.8 Downgrade 8.60 uses them for a plain
 * (non-OTC) client. Server opcodes cite the writer in protocolgame.cpp;
 * client opcodes the parsePacketOnDispatcher switch.
 */
import { ClientOp as ClientOp76, ServerOp as ServerOp76 } from '../7.6/opcodes';

export const ClientOp = {
  ...ClientOp76,
  Extended: 0x32,
  Loot: 0x8f,
  BrowseField: 0xcb,
  // parseEnableSharedPartyExperience :3242 (dispatched at :1968)
  EnableSharedPartyExperience: 0xa8,
  // parsePlayerPurchase :3101, parsePlayerSale :3113, playerCloseShop :1833
  ShopBuy: 0x7a,
  ShopSell: 0x7b,
  ShopClose: 0x7c,
  RequestQuestLog: 0xf0,
  RequestQuestLine: 0xf1,
} as const;

export const ServerOp = {
  ...ServerOp76,
  Extended: 0x32,
  // onConnect :1384 — first, unencrypted game-socket frame.
  GameChallenge: 0x1f,
  // login :793 — waiting list: String message, U8 retry seconds, then close.
  LoginQueue: 0x16,
  // sendFYIBox :4663
  FYIBox: 0x15,
  // NPC trade: sendShop :4064, sendSaleItemList :4140, sendCloseShop :4133.
  ShopOpen: 0x7a,
  ShopGoods: 0x7b,
  ShopClose: 0x7c,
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
