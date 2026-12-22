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
   * runs when its own reply arrives.
   */
  request(send: () => boolean, onReply: ChannelListReply): boolean {
    if (!send()) return false;
    this.waiting.push(onReply);
    return true;
  }

  /** Hand the next reply to its asker; unsolicited replies are dropped. */
  deliver(channels: readonly ChatChannelInfo[]): void {
    this.waiting.shift()?.(channels);
  }
}
