import { describe, expect, it } from 'vitest';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';
import { InputPacket } from '../lib/net/common/InputPacket';
import { createLogoutIntent, LOGOUT_DECISION_GRACE_MS } from '../lib/jamera/logoutIntent';

const frame = (): InputPacket => new InputPacket(new Uint8Array([0x1e]).buffer);

function setup() {
  let time = 1000;
  const dispatcher = new PacketDispatcher();
  dispatcher.on(0x1e, () => {});
  const intent = createLogoutIntent(dispatcher, () => time);
  return { intent, dispatcher, advance: (ms: number) => { time += ms; } };
}

describe('logout intent', () => {
  it('keeps a successful logout deliberate when the close follows in-flight frames', () => {
    const { intent, dispatcher, advance } = setup();
    intent.request();
    advance(120);
    dispatcher.dispatch(frame()); // sent before the server processed the logout
    advance(50);
    // Server closed the socket: onLeaveGame reads the intent.
    expect(intent.pending).toBe(true);
  });

  it('treats a connection drop after a refused logout as unexpected', () => {
    const { intent, dispatcher, advance } = setup();
    intent.request();
    advance(200);
    dispatcher.dispatch(frame()); // "You may not logout during a fight" or similar
    expect(intent.pending).toBe(true);
    advance(LOGOUT_DECISION_GRACE_MS);
    dispatcher.dispatch(frame()); // idle ping: play continued
    advance(60_000);
    // Later unrelated socket loss.
    expect(intent.pending).toBe(false);
  });

  it('covers silent script refusals through any later frame', () => {
    const { intent, dispatcher, advance } = setup();
    intent.request();
    advance(LOGOUT_DECISION_GRACE_MS + 1);
    dispatcher.dispatch(frame());
    expect(intent.pending).toBe(false);
  });

  it('gives a repeated request its own window', () => {
    const { intent, dispatcher, advance } = setup();
    intent.request();
    advance(LOGOUT_DECISION_GRACE_MS - 10);
    intent.request();
    advance(20);
    dispatcher.dispatch(frame());
    expect(intent.pending).toBe(true);
  });

  it('shares the frame observation with other waiters and stops on dispose', () => {
    const { intent, dispatcher, advance } = setup();
    let other = 0;
    dispatcher.nextFrame(() => { other++; });
    intent.request();
    intent.dispose();
    advance(LOGOUT_DECISION_GRACE_MS + 1);
    dispatcher.dispatch(frame());
    expect(other).toBe(1);
    expect(intent.pending).toBe(false);
  });
});
