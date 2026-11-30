/** Number of manual retries remaining is bounded per interrupted session.
 * Reconnection starts immediately, with back-off after unsuccessful handshakes. */
export function reconnectDelay(failed: number): number | null {
  return [0, 1000, 2000][failed] ?? null;
}
