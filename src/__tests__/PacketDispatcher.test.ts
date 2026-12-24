import { describe, it, expect, vi } from 'vitest';
import { diagnosticsText } from '../lib/diagnostics';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';
import { InputPacket } from '../lib/net/common/InputPacket';
import { OutputPacket } from '../lib/net/common/OutputPacket';

function makePacket(...opcodes: number[]): InputPacket {
  const out = new OutputPacket();
  for (const op of opcodes) out.addU8(op);
  return new InputPacket(out.toArrayBuffer());
}

describe('PacketDispatcher', () => {
  it('dispatches to registered handler', () => {
    const dispatcher = new PacketDispatcher();
    const handler = vi.fn();
    dispatcher.on(0x64, handler);

    dispatcher.dispatch(makePacket(0x64));
    expect(handler).toHaveBeenCalledOnce();
  });

  it('calls default handler for unregistered opcodes', () => {
    const dispatcher = new PacketDispatcher();
    const defaultHandler = vi.fn();
    dispatcher.onDefault(defaultHandler);

    dispatcher.dispatch(makePacket(0xff));
    expect(defaultHandler).toHaveBeenCalledOnce();
  });

  it('does not call handler after removal', () => {
    const dispatcher = new PacketDispatcher();
    const handler = vi.fn();
    dispatcher.on(0x64, handler);
    dispatcher.off(0x64);

    dispatcher.dispatch(makePacket(0x64));
    expect(handler).not.toHaveBeenCalled();
  });

  it('registers multiple opcodes to same handler', () => {
    const dispatcher = new PacketDispatcher();
    const handler = vi.fn();
    dispatcher.onMany([0x65, 0x66, 0x67], handler);

    dispatcher.dispatch(makePacket(0x65));
    dispatcher.dispatch(makePacket(0x66));
    dispatcher.dispatch(makePacket(0x67));
    expect(handler).toHaveBeenCalledTimes(3);
  });
});

it('can await and cancel the next inbound frame without replacing opcode handlers', () => {
  const d = new PacketDispatcher(), observed = vi.fn(), handled = vi.fn();
  d.on(1,handled);
  const cancel = d.nextFrame(observed);
  cancel();
  d.dispatch(makePacket(1));
  expect(observed).not.toHaveBeenCalled();
  d.nextFrame(observed);
  d.dispatch(makePacket(1));
  d.dispatch(makePacket(1));
  expect(observed).toHaveBeenCalledOnce();
  expect(handled).toHaveBeenCalledTimes(3);
});

describe('packet bounds (#690)', () => {
  it('wrap each packet, a throw or an unknown opcode included', () => {
    const d = new PacketDispatcher();
    const log: string[] = [];
    d.setPacketBounds({ begin: () => log.push('begin'), end: () => log.push('end') });
    d.on(1, () => log.push('one'));
    d.on(2, () => { throw new Error('bad'); });
    d.dispatch(makePacket(1, 1));
    expect(() => d.dispatch(makePacket(1, 2))).toThrow('bad');
    d.dispatch(makePacket(1, 0x7f, 1));
    expect(log).toEqual([
      'begin', 'one', 'one', 'end',
      'begin', 'one', 'end',
      'begin', 'one', 'end',
    ]);
    d.setPacketBounds(null);
    d.dispatch(makePacket(1));
    expect(log.at(-1)).toBe('one');
  });
});

describe('packets this client cannot read', () => {
  const messages = (): string[] => JSON.parse(diagnosticsText()).map((entry: { message: string }) => entry.message);

  it('names the packet and the one before it, drops the rest of the frame and reads the next frame', () => {
    const d = new PacketDispatcher(), known = vi.fn();
    d.on(1, known);
    d.dispatch(makePacket(1, 0x7e, 1, 1));
    expect(messages().at(-1)).toBe('Unhandled opcode 0x7e after 0x01');
    d.dispatch(makePacket(0x7d));
    expect(messages().at(-1)).toBe('Unhandled opcode 0x7d after 0x01');
    d.dispatch(makePacket(1));
    expect(known).toHaveBeenCalledTimes(2);
  });

  it('names a packet that ends too early', () => {
    const d = new PacketDispatcher();
    d.on(1, () => {});
    d.on(2, packet => { packet.getU32(); });
    expect(() => d.dispatch(makePacket(1, 2, 9))).toThrow();
    expect(messages().at(-1)).toBe('Broken packet 0x02 after 0x01');
  });
});
