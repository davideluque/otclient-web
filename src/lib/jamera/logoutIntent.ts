import type { PacketDispatcher } from '../net/common/PacketDispatcher';

/**
 * How long after a logout request an inbound frame still might predate the
 * server's decision. A frame received `t` ms after the request was sent at
 * or after `t - downlink`; the server decided at `uplink`. Once `t` exceeds
 * the round trip, the frame was sent after a refusal. Five seconds is well
 * above any playable round trip and matches Jamera's idle ping cadence.
 */
export const LOGOUT_DECISION_GRACE_MS = 5000;

export interface LogoutIntent {
  /** Record that the player asked to log out (after the request is sent). */
  request(): void;
  /** True while a logout request is outstanding and play has not resumed. */
  readonly pending: boolean;
  dispose(): void;
}

/**
 * Scopes a logout request to its exchange with the server. Jamera's
 * Protocol76::logout either closes the connection in the same dispatcher
 * task or refuses (no-logout tile, fight, or an onLogout script) and keeps
 * the session alive, sometimes without any message. A successful logout
 * sends nothing after the close, so any frame that arrives after the grace
 * window shows the server refused and play continued. A later socket loss
 * is then reported as unexpected.
 */
export function createLogoutIntent(
  dispatcher: Pick<PacketDispatcher, 'nextFrame'>,
  now: () => number = () => performance.now(),
  graceMs = LOGOUT_DECISION_GRACE_MS,
): LogoutIntent {
  let requestedAt = 0;
  let pending = false;
  let cancelFrame: (() => void) | null = null;

  function onFrame(): void {
    cancelFrame = null;
    if (!pending) return;
    if (now() - requestedAt >= graceMs) {
      pending = false;
      return;
    }
    cancelFrame = dispatcher.nextFrame(onFrame);
  }

  return {
    request() {
      requestedAt = now();
      pending = true;
      cancelFrame ??= dispatcher.nextFrame(onFrame);
    },
    get pending() { return pending; },
    dispose() {
      pending = false;
      cancelFrame?.();
      cancelFrame = null;
    },
  };
}
