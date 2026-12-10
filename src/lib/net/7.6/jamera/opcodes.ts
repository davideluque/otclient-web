/**
 * Opcodes the Jamera server adds on top of canonical OT 7.6. Kept apart from
 * ../opcodes.ts because they are not 7.6 wire format: 0x7A-0x7C collide with
 * real 8.x NPC trade opcodes, and 0x16 is a Jamera-only login queue frame.
 */
import { ClientOp, ServerOp } from '../opcodes';

export const JameraServerOp = {
  ...ServerOp,
  // Protocol76::login sends the queue on the game socket, then closes it.
  LoginQueue: 0x16,
  // NPC shop window (docs/protocol/npc-shop.md).
  ShopOpen: 0x7a,
  ShopGoods: 0x7b,
  ShopClose: 0x7c,
} as const;

export const JameraClientOp = {
  ...ClientOp,
  ShopBuy: 0x7a,
  ShopSell: 0x7b,
  ShopClose: 0x7c,
} as const;
