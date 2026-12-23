import type { ChatChannelInfo } from '../net/common/types';

export type ChannelListReply = (channels: readonly ChatChannelInfo[]) => void;

/**
 * Routes channel-list replies to whoever asked. The server answers every
 * request (0x97) with one list (0xAB), in order, and the reply names no
 * requester. Two features ask: the chat channel picker, and auto-attack,
 * which uses the reply as an ordering barrier after a stop. Queueing the
 * askers keeps one feature from consuming the other's reply.
 */
export class ChannelListRequests {
  private waiting: ChannelListReply[] = [];

  /**
   * `send` writes the request and reports whether it went out. `onReply`
   * runs when its own reply arrives. Returns null when nothing was sent,
   * else a function that withdraws the request (for an asker that gives up
   * waiting; its reply, if it still comes, then goes to the next asker).
   */
  request(send: () => boolean, onReply: ChannelListReply): (() => void) | null {
    if (!send()) return null;
    this.waiting.push(onReply);
    return () => {
      const at = this.waiting.indexOf(onReply);
      if (at >= 0) this.waiting.splice(at, 1);
    };
  }

  /** Hand the next reply to its asker; unsolicited replies are dropped. */
  deliver(channels: readonly ChatChannelInfo[]): void {
    this.waiting.shift()?.(channels);
  }
}
