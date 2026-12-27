import { recordBrokenPacket, recordUnhandledOpcode } from '../../diagnostics';
import { ParseError } from '../../parseError';
import { debugConsole } from '../../debugConsole';
import type { InputPacket } from './InputPacket';

export type OpcodeHandler = (packet: InputPacket) => void;

export interface PacketBounds {
  begin(): void;
  end(): void;
}

export class PacketDispatcher {
  private frameListeners = new Set<() => void>();

  /**
   * One-shot liveness observation. Leaves opcode handlers and packet offsets
   * intact. Several observers may wait at once (TV resume probe, logout intent).
   */
  nextFrame(listener: () => void): () => void {
    const once = (): void => listener();
    this.frameListeners.add(once);
    return () => { this.frameListeners.delete(once); };
  }

  private handlers = new Map<number, OpcodeHandler>();
  private defaultHandler: OpcodeHandler | null = null;
  private bounds: PacketBounds | null = null;
  /** The packet read last, also from the frame before. */
  private previous: number | null = null;
  /** In a handler: the opcode of the packet directly before this one. */
  get previousOpcode(): number | null { return this.previous; }

  /**
   * Called around every packet's handlers, a throw included. Replaces any
   * previous bounds, like on(): the live GameWorld batches its change
   * notifications per packet with it.
   */
  setPacketBounds(bounds: PacketBounds | null): void {
    this.bounds = bounds;
  }

  on(opcode: number, handler: OpcodeHandler): void {
    this.handlers.set(opcode, handler);
  }

  onMany(opcodes: number[], handler: OpcodeHandler): void {
    for (const op of opcodes) {
      this.handlers.set(op, handler);
    }
  }

  onDefault(handler: OpcodeHandler): void {
    this.defaultHandler = handler;
  }

  off(opcode: number): void {
    this.handlers.delete(opcode);
  }

  /**
   * Processes all opcodes in the packet (some server packets contain multiple).
   */
  dispatch(packet: InputPacket): void {
    if (this.frameListeners.size > 0 && packet.bytesLeft > 0) {
      // Snapshot first: a listener may re-arm for the following frame.
      const listeners = [...this.frameListeners];
      this.frameListeners.clear();
      for (const listener of listeners) listener();
    }
    const bounds = this.bounds;
    bounds?.begin();
    try {
      this.dispatchOpcodes(packet);
    } finally {
      bounds?.end();
    }
  }

  private dispatchOpcodes(packet: InputPacket): void {
    while (packet.bytesLeft > 0) {
      const opcode = packet.getU8();
      const handler = this.handlers.get(opcode);

      if (handler) {
        try {
          handler(packet);
        } catch (e) {
          if (e instanceof ParseError) recordBrokenPacket(opcode, this.previous);
          throw e;
        }
      } else if (this.defaultHandler) {
        this.defaultHandler(packet);
        return; // Can't continue — unknown opcode means unknown data length
      } else {
        recordUnhandledOpcode(opcode, this.previous);
        debugConsole?.warn(`Unhandled opcode: 0x${opcode.toString(16).padStart(2, '0')}`,
          'after', this.previous === null ? 'nothing' : '0x' + this.previous.toString(16).padStart(2, '0'));
        return; // Can't determine packet boundary for unknown opcodes
      }
      this.previous = opcode;
    }
  }
}
