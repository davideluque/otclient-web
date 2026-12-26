import { recordFailure } from '../../diagnostics';
import { debugConsole } from '../../debugConsole';
import { InputPacket } from './InputPacket';
import { OutputPacket } from './OutputPacket';
import { createFrameCodec, FrameError, type FrameBytes, type FrameCodec, type FrameMode } from './frameCodec';
import { ParseError } from '../../parseError';
import type { XteaKey } from './xtea';

export type PacketHandler = (packet: InputPacket) => void;

/**
 * WebSocket connection to the OT server via the TCP proxy.
 * Splits the stream on the 2-byte length prefix and hands each frame to a
 * FrameCodec chosen by the protocol's `framing` mode. Every connect() starts
 * a fresh codec, so encryption state never carries over to a new socket.
 */
export class Connection {
  private ws: WebSocket | null = null;
  private readonly frameMode: FrameMode;
  private codec: FrameCodec;
  private onPacket: PacketHandler | null = null;
  private onClose: ((code: number, reason: string) => void) | null = null;
  private onError: ((err: string) => void) | null = null;
  private onControl: ((text: string) => void) | null = null;
  private receiveBuffer = new Uint8Array(0);
  private heard = false;
  /** Bytes of this socket's stream before `receiveBuffer`, and up to the end of the last frame taken from it. */
  private consumed = 0;
  private frameEnd = 0;

  private proxyUrl: string;

  constructor(proxyUrl: string, frameMode: FrameMode = 'plain') {
    this.proxyUrl = proxyUrl;
    this.frameMode = frameMode;
    this.codec = createFrameCodec(frameMode);
  }

  setPacketHandler(handler: PacketHandler): void {
    this.onPacket = handler;
  }

  /** `handler` gets the WebSocket close code (1006 when the link just broke) and reason. */
  setCloseHandler(handler: (code: number, reason: string) => void): void {
    this.onClose = handler;
  }

  setErrorHandler(handler: (err: string) => void): void {
    this.onError = handler;
  }

  /**
   * Opt this socket into the proxy's latency probe (proxy/latencyProbe.ts):
   * the next connect() asks for it with `?probe=1`, and the proxy's text
   * frames go to `handler`. Game bytes stay binary frames either way.
   */
  setControlHandler(handler: ((text: string) => void) | null): void {
    this.onControl = handler;
  }

  /** Whether game bytes arrived since the last call. A flag keeps the cost per packet to one store. */
  takeHeard(): boolean {
    const heard = this.heard;
    this.heard = false;
    return heard;
  }

  /** Where in the server's stream the frame being handled ends, in bytes since the socket opened. */
  get streamPosition(): number {
    return this.frameEnd;
  }

  /** Send a probe control message as a text frame (never reaches the game server). */
  sendControl(text: string): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(text);
    return true;
  }

  /**
   * Encrypt every later frame on this socket, both directions. Callers flip
   * this by connection state — right after sending the packet that carried
   * the key — never by guessing from incoming frame sizes.
   */
  startEncryption(key: XteaKey): void {
    this.codec.startEncryption(key);
  }

  connect(path: string): Promise<void> {
    // Reconnects must retire the previous socket first. Otherwise a late
    // close/message from the stale socket can mutate this shared Connection.
    this.disconnect();
    this.codec = createFrameCodec(this.frameMode);
    this.consumed = this.frameEnd = 0;

    return new Promise((resolve, reject) => {
      const url = `${this.proxyUrl}${path}${this.onControl ? `${path.includes('?') ? '&' : '?'}probe=1` : ''}`;
      const ws = new WebSocket(url);
      this.ws = ws;
      ws.binaryType = 'arraybuffer';

      ws.onopen = () => {
        if (this.ws !== ws) return;
        resolve();
      };

      ws.onerror = () => {
        if (this.ws !== ws) return;
        const msg = `WebSocket connection failed: ${url}`;
        this.onError?.(msg);
        reject(new Error(msg));
      };

      ws.onclose = (event) => {
        if (this.ws !== ws) return;
        this.ws = null;
        this.receiveBuffer = new Uint8Array(0);
        if (event.code) debugConsole?.info(`[net] closed: ${event.code} ${event.reason}`);
        this.onClose?.(event.code, event.reason);
      };

      ws.onmessage = (event: MessageEvent) => {
        if (this.ws !== ws) return;
        // Text frames are proxy control messages, never game bytes.
        if (typeof event.data === 'string') {
          this.onControl?.(event.data);
          return;
        }
        this.heard = true;
        this.handleData(new Uint8Array(event.data as ArrayBuffer));
      };
    });
  }

  disconnect(): void {
    const ws = this.ws;
    if (ws) {
      ws.onopen = null;
      ws.onerror = null;
      ws.onclose = null;
      ws.onmessage = null;
      ws.close();
    }
    this.ws = null;
    this.receiveBuffer = new Uint8Array(0);
  }

  /** Send one packet, framed (and encrypted, once started) by the codec. Returns false when it could not be sent. */
  send(packet: OutputPacket): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      recordFailure('Packet send failed');
      return false;
    }

    try {
      const frame = this.codec.encode(packet.toUint8Array());
      this.ws.send(frame.buffer);
      return true;
    } catch (error) {
      recordFailure('Packet send failed');
      throw error;
    }
  }

  /**
   * Handle incoming data: buffer, extract framed packets, decrypt, dispatch.
   */
  private handleData(data: Uint8Array): void {
    // Append to receive buffer — reuse capacity when possible
    if (this.receiveBuffer.length === 0) {
      this.receiveBuffer = new Uint8Array(data);
    } else {
      const combined = new Uint8Array(this.receiveBuffer.length + data.length);
      combined.set(this.receiveBuffer);
      combined.set(data, this.receiveBuffer.length);
      this.receiveBuffer = combined;
    }

    // Extract complete packets
    let offset = 0;
    while (offset + 2 <= this.receiveBuffer.length) {
      const packetLen = this.receiveBuffer[offset] | (this.receiveBuffer[offset + 1] << 8);

      if (offset + 2 + packetLen > this.receiveBuffer.length) break; // incomplete

      const body = this.receiveBuffer.slice(offset + 2, offset + 2 + packetLen);
      offset += 2 + packetLen;
      this.frameEnd = this.consumed + offset;

      // A frame that fails its checksum or decrypts to a bad inner length
      // is dropped; the length prefix still bounds it, so later frames in
      // the buffer stay well-defined.
      let packetData: FrameBytes;
      try {
        packetData = this.codec.decode(body);
      } catch (e) {
        if (!(e instanceof FrameError)) throw e;
        recordFailure('Corrupt frame dropped');
        debugConsole?.warn('[net] dropped corrupt frame:', e.message);
        continue;
      }

      // Dispatch to handler. A malformed packet (handler reading past
      // the frame -> ParseError) must not abort this loop: packet
      // boundaries come from the length prefix, so later frames in the
      // buffer are still well-defined. Drop the bad frame, keep going.
      const packet = new InputPacket(packetData.buffer);
      try {
        this.onPacket?.(packet);
      } catch (e) {
        if (!(e instanceof ParseError)) throw e;
        recordFailure('Malformed packet dropped');
        debugConsole?.warn('[net] dropped malformed packet:', e.message);
      }
    }

    // Trim consumed bytes from buffer
    if (offset > 0) {
      this.consumed += offset;
      this.receiveBuffer = offset < this.receiveBuffer.length
        ? this.receiveBuffer.slice(offset)
        : new Uint8Array(0);
    }
  }
}
