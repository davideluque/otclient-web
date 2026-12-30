import { recordFailure } from '../../diagnostics';
import { debugConsole } from '../../debugConsole';
import { Connection } from './Connection';
import { PacketDispatcher } from './PacketDispatcher';
import type { ProxyProbePort } from './proxyProbe';
import { generateXteaKey, type XteaKey } from './xtea';
import type { InputPacket } from './InputPacket';
import { OutputPacket } from './OutputPacket';
import { spanBegin, spanEnd } from '../../frameSpans';
import { ATTEMPT_TIMEOUT_MS, describeClose, type ConnectionFailure } from './reconnect';
import type {
  GameProtocol,
  CharacterInfo,
  GameChallenge,
  LoginQueue,
  LoginResponse,
} from './types';

export type GameClientState =
  | 'disconnected'
  | 'logging_in'
  | 'character_list'
  | 'queued'
  | 'entering_game'
  | 'in_game';

export interface GameClientEvents {
  onStateChange?: (state: GameClientState) => void;
  onCharacterList?: (characters: CharacterInfo[], premiumDays: number, motd?: string) => void;
  onQueue?: (queue: LoginQueue) => void;
  onLoginError?: (message: string) => void;
  onGamePacket?: (packet: InputPacket) => void;
  onDisconnect?: () => void;
}

const UNREACHABLE: ConnectionFailure = { text: 'Cannot reach the server.' };
const LOST: ConnectionFailure = { text: 'The connection to the server was lost.' };
/** Checks per silence timeout. Counting quiet checks, not elapsed time, survives sleeping devices and throttled tabs. */
const SILENCE_CHECKS = 5;
/** A line that is asked about, in steps for the same reason. What came in while the page stood still arrives first and proves nothing. */
const LINE_STEP_MS = 250;
/** When an answer is slow, and when none will come. The second pair is for a server that is not asked but pings by itself every five seconds. */
const LINE_ASKED = { slow: 4, dead: 16 }, LINE_PINGED = { slow: 24, dead: 48 };

/**
 * High-level game client that manages the login flow and game connection.
 * Protocol-agnostic: receives a GameProtocol implementation via constructor
 * injection rather than importing version-specific builders/parsers directly.
 */
export class GameClient {
  private proxyUrl: string;
  private loginConn: Connection;
  private gameConn: Connection | null = null;
  private state: GameClientState = 'disconnected';
  private events: GameClientEvents;
  private dispatcher: PacketDispatcher;
  private protocol: GameProtocol;
  private proxyProbe: ProxyProbePort | null = null;
  private account = '';
  private password = '';
  private lastFailure: ConnectionFailure | null = null;
  private lastAction = 0;
  private readonly interactionOpcodes: Set<number>;
  private interactions = 0;
  private silenceTimer: ReturnType<typeof setInterval> | undefined;
  private answerTimer: ReturnType<typeof setTimeout> | undefined;
  private muted = false;
  private stopLineCheck: (() => void) | null = null;
  /** When the game server's last message arrived. */
  heardAt = -Infinity;

  constructor(proxyUrl: string, events: GameClientEvents, protocol: GameProtocol) {
    this.proxyUrl = proxyUrl;
    this.loginConn = new Connection(proxyUrl, protocol.config.framing);
    this.events = events;
    this.dispatcher = new PacketDispatcher();
    this.protocol = protocol;
    const op = protocol.clientOpcodes;
    this.interactionOpcodes = new Set([
      op.UseItem, op.UseItemWith, op.UseItemOnCreature, op.LookAt, op.LookInTrade, op.Attack,
      op.AutoWalk, op.MoveNorth, op.MoveEast, op.MoveSouth, op.MoveWest,
      op.MoveNorthEast, op.MoveSouthEast, op.MoveSouthWest, op.MoveNorthWest,
    ]);

    // Auto-pong the server's keepalive. Canonical Tibia 7.x: the server
    // sends a Ping every few seconds and treats the session as dead if
    // we don't respond with the same opcode promptly. Without this, we
    // pass game login fine, then get disconnected after the first
    // server-side ping interval expires. Registered on construction so
    // any consumer that wants to also handle Ping can overwrite —
    // `PacketDispatcher.on` is last-write-wins. Other opcode-handling
    // decisions (which packets to skip vs render) belong to consumers,
    // not this protocol-level client.
    this.dispatcher.on(this.protocol.serverOpcodes.Ping, () => {
      this.sendPong();
      if (this.gameConn) this.proxyProbe?.heardPing(this.gameConn.streamPosition);
    });
    // A reason sent during play comes right before the server closes the socket.
    this.dispatcher.on(this.protocol.serverOpcodes.GameLoginRefusal, (packet) => {
      const text = packet.getString(), refusal = this.protocol.login.classifyRefusal?.(text);
      this.lastFailure = refusal === 'blocked' ? { text, refusal } : { text };
    });
  }

  /** Measure proxy latency on every later game socket (metrics mode); null to stop. */
  setProxyProbe(probe: ProxyProbePort | null): void {
    this.proxyProbe?.detach();
    this.proxyProbe = probe;
  }

  /**
   * Reply to a server-initiated Ping. Uses `gameConn.send` directly so
   * we can respond during `entering_game` too (packets can arrive on
   * the game socket before `setState('in_game')` has run). Silent if
   * `gameConn` isn't up — Connection.send already no-ops on a closed
   * WebSocket.
   */
  private sendPong(): void {
    if (!this.gameConn) return;
    const pong = new OutputPacket();
    pong.addU8(this.protocol.clientOpcodes.Ping);
    try {
      this.gameConn.send(pong);
    } catch (err) {
      debugConsole?.warn('[net] pong failed:', err instanceof Error ? err.message : err);
    }
  }

  /** Ask the server for a ping. Unlike send(), it does not count as something the player did. */
  private askPing(opcode: number): boolean {
    if (this.state !== 'in_game' || !this.gameConn) return false;
    const question = new OutputPacket();
    question.addU8(opcode);
    return this.gameConn.send(question);
  }

  /** Why the last login or game connection ended; null while none has failed. */
  get failure(): ConnectionFailure | null {
    return this.lastFailure;
  }

  /** Date.now() of the player's last game packet; keepalives do not count. 0 before the first. */
  get lastActionAt(): number {
    return this.lastAction;
  }

  /** Counts uses, looks, walks and attacks, including two sent in the same millisecond. */
  get interactionCount(): number { return this.interactions; }

  isCurrentAccount(account: string): boolean {
    return this.account === account;
  }

  getState(): GameClientState {
    return this.state;
  }

  getDispatcher(): PacketDispatcher {
    return this.dispatcher;
  }

  /**
   * Expose the injected protocol so consumers (GameWorld, ChatUI, etc.)
   * can read its opcode constants and call its builders without having
   * to construct a parallel `GameProtocol` instance just to peek at
   * version-specific values.
   */
  getProtocol(): GameProtocol {
    return this.protocol;
  }

  /**
   * Step 1: Connect to login server and request character list.
   */
  async login(account: string, password: string): Promise<void> {
    this.account = account;
    this.password = password;
    this.lastFailure = null;
    this.setState('logging_in');

    this.loginConn.setPacketHandler((packet) => {
      this.handleLoginResponse(packet);
    });

    this.loginConn.setCloseHandler((code, reason) => {
      // Login sockets normally close after delivering the list. Only an
      // earlier close strands the form waiting for a reply that cannot arrive.
      if (this.state !== 'logging_in') return;
      recordFailure('Connection unavailable');
      this.fail(describeClose(code, reason) ?? { text: 'The game server does not answer right now.', refusal: 'later' });
    });
    this.loginConn.setErrorHandler(() => {
      if (this.state === 'logging_in') recordFailure('Connection unavailable');
      this.fail(UNREACHABLE);
    });

    const xteaKey = this.newSessionKey();
    let loginPacket: OutputPacket;
    try {
      loginPacket = this.protocol.login.buildLoginRequest(account, password, xteaKey);
    } catch {
      // For example a password too long for the encrypted block. Trying again cannot help.
      this.fail({ text: 'The login could not be sent. Check the account and password.', refusal: 'final' });
      return;
    }

    try {
      await this.loginConn.connect('/login');
      this.loginConn.send(loginPacket);
      if (xteaKey) this.loginConn.startEncryption(xteaKey);
    } catch {
      if (this.state === 'logging_in' || this.state === 'entering_game') recordFailure('Connection unavailable');
      this.setState('disconnected');
    }
  }

  /**
   * Step 2: Select a character and connect to the game server.
   *
   * The game phase routes through the same WebSocket proxy as the login
   * phase, NOT `character.worldIp:worldPort`. Browsers cannot open raw
   * TCP sockets, so a WS↔TCP bridge is always in the path; our proxy is
   * single-target (one `OT_HOST` env var, routes by `/login` vs `/game`
   * path), which means `character.worldIp` — the OT server's view of
   * itself — isn't a usable target from the browser. It's logged for
   * diagnostics and so the announced address remains visible.
   *
   * `worldIp` becomes a real target again only if (a) the OT server
   * speaks WebSocket natively, removing the proxy from the path, or
   * (b) the proxy learns to route on a client-supplied target (multi-
   * world support). Both require paired client+proxy changes; out of
   * scope here.
   */
  async selectCharacter(character: CharacterInfo): Promise<void> {
    this.lastFailure = null;
    this.setState('entering_game');
    this.loginConn.disconnect();

    debugConsole?.info(
      `[net] game phase: announced ${character.worldIp}:${character.worldPort}, routing via proxy ${this.proxyUrl}`,
    );
    // Disconnect any prior gameConn before reassigning — otherwise a
    // second selectCharacter call (rapid retry, future programmatic
    // re-select) would orphan the previous WebSocket.
    this.gameConn?.disconnect();
    const gameConn = new Connection(this.proxyUrl, this.protocol.config.framing);
    this.gameConn = gameConn;
    const probe = this.proxyProbe;
    if (probe) {
      probe.detach();
      gameConn.setControlHandler((text) => { if (this.gameConn === gameConn) probe.receive(text); });
      const { pingRequest } = this.protocol.config;
      probe.attach(
        (text) => this.gameConn === gameConn && gameConn.sendControl(text),
        pingRequest === undefined ? undefined : () => this.gameConn === gameConn && this.askPing(pingRequest),
      );
    }

    // Versions with a login challenge (8.x) speak first on the game socket:
    // the game login can only be built once that frame has been read.
    const expectsChallenge = this.protocol.config.gameChallenge === true;
    let awaitingChallenge = expectsChallenge;
    gameConn.setPacketHandler((packet) => {
      if (awaitingChallenge) {
        awaitingChallenge = false;
        this.answerGameChallenge(gameConn, character, packet);
        return;
      }
      if (this.state === 'entering_game' && !this.admitFirstGameFrame(packet)) return;
      this.heardAt = performance.now();
      const span = spanBegin('packets');
      try {
        this.dispatcher.dispatch(packet);
      } finally {
        spanEnd(span);
      }
    });

    this.gameConn.setCloseHandler((code, reason) => {
      const admissionFailed = this.state === 'entering_game';
      // A kick message explains more than the close that follows it.
      this.lastFailure ??= describeClose(code, reason) ?? LOST;
      if (admissionFailed) this.events.onLoginError?.(this.lastFailure.text);
      this.setState('disconnected');
      if (admissionFailed) recordFailure('Connection unavailable');
      this.events.onDisconnect?.();
    });

    this.gameConn.setErrorHandler(() => {
      const admissionFailed = this.state === 'entering_game';
      this.gameConn?.disconnect();
      this.fail(admissionFailed ? UNREACHABLE : this.lastFailure ?? LOST);
      if (admissionFailed) recordFailure('Connection unavailable');
    });

    try {
      await gameConn.connect('/game');
      // With a challenge, the packet handler sends the login once it arrives.
      if (!expectsChallenge) {
        this.sendGameLogin(gameConn, character);
      }
    } catch {
      if (this.state === 'logging_in' || this.state === 'entering_game') recordFailure('Connection unavailable');
      this.setState('disconnected');
    }
  }

  /**
   * Answer the game server's login challenge (its first frame) with the
   * game login. Anything else in that slot means the server is not speaking
   * the expected protocol: give up rather than guess.
   */
  private answerGameChallenge(gameConn: Connection, character: CharacterInfo, packet: InputPacket): void {
    if (this.gameConn !== gameConn || this.state !== 'entering_game') return;
    let challenge: GameChallenge | null;
    try {
      challenge = this.protocol.login.readGameChallenge?.(packet) ?? null;
    } catch {
      challenge = null; // a truncated frame is no challenge either
    }
    if (!challenge) {
      recordFailure('Game login refused');
      gameConn.disconnect();
      this.fail({ text: 'The game server did not send a login challenge.' });
      return;
    }
    try {
      this.sendGameLogin(gameConn, character, challenge);
    } catch {
      recordFailure('Connection unavailable');
      gameConn.disconnect();
      this.setState('disconnected');
    }
  }

  /** Build and send the game-login packet, then switch the socket to its session key. */
  private sendGameLogin(gameConn: Connection, character: CharacterInfo, challenge?: GameChallenge): void {
    // The key must exist before the login packet is built: encrypting
    // versions carry it inside that packet's RSA block, and every frame
    // after it (both directions) is XTEA-encrypted.
    const xteaKey = this.newSessionKey();
    const gamePacket = this.protocol.login.buildGameLogin(
      this.account,
      character.name,
      this.password,
      xteaKey,
      challenge,
    );
    gameConn.send(gamePacket);
    if (xteaKey) gameConn.startEncryption(xteaKey);
    // The password has served its purpose (login request + game login
    // packet); every later flow that needs it starts with a fresh
    // login(). Don't retain credentials in memory for the whole session.
    this.password = '';
  }

  /**
   * A fresh XTEA key for one socket when the framing encrypts, else
   * undefined (7.6 sends no key and stays plain).
   */
  private newSessionKey(): XteaKey | undefined {
    return this.protocol.config.framing === 'plain' ? undefined : generateXteaKey();
  }

  /**
   * The first game frame decides admission: responses that arrive instead
   * of the world are consumed here, in order, before any world handler is
   * mounted. Returns true when the frame should be dispatched as game data.
   */
  private admitFirstGameFrame(packet: InputPacket): boolean {
    const queue = this.protocol.login.readQueue?.(packet) ?? null;
    if (queue) {
      // Detaches the close handler, so the server's own close after the
      // queue frame cannot overwrite 'queued' with 'disconnected'.
      this.gameConn?.disconnect();
      this.setState('queued');
      this.events.onQueue?.(queue);
      return false;
    }
    const refusal = this.protocol.login.readGameLoginRefusal(packet);
    if (refusal !== null) {
      // Server text goes to the screen only; diagnostics keep a fixed label.
      recordFailure('Game login refused');
      this.gameConn?.disconnect();
      this.refuse(refusal);
      return false;
    }
    // Mount world handlers before dispatching the first admitted frame.
    this.setState('in_game');
    return true;
  }

  retryQueue(character: CharacterInfo, password: string): void {
    if (this.state !== 'queued') return;
    this.password = password;
    void this.selectCharacter(character);
  }

  /** Close both sockets; `reason`, when given, is reported via onLoginError. */
  disconnect(reason?: string): void {
    this.loginConn.disconnect();
    this.gameConn?.disconnect();
    this.setState('disconnected');
    if (reason) this.events.onLoginError?.(reason);
  }

  /**
   * Send a packet to the game server. Throws if not currently `in_game`
   * — silent no-ops would hide the most common caller bug (firing
   * packets before the login handshake completes). The connection's frame
   * codec encrypts automatically once the login packet has carried the key.
   * Pass `fromPlayer: false` for what the client sends by itself, so it does
   * not make an absent player look present (`lastActionAt`).
   */
  send(packet: OutputPacket, fromPlayer = true): boolean {
    if (this.state !== 'in_game') {
      recordFailure('Packet send failed');
      throw new Error(`Cannot send packet: client state is ${this.state}`);
    }
    if (!this.gameConn) {
      // Defense in depth: the state machine guarantees gameConn is set
      // whenever state is in_game, but spelling out a distinct error
      // makes any future state/connection desync easier to spot.
      recordFailure('Packet send failed');
      throw new Error('Cannot send packet: game connection is not initialized');
    }
    if (this.muted) return false;
    if (fromPlayer) this.lastAction = Date.now();
    if (this.interactionOpcodes.has(packet.toUint8Array()[0])) this.interactions++;
    return this.gameConn.send(packet);
  }

  /** Runs this and sends nothing meanwhile: what the windows of a lost session say as they close is not meant for the new one. */
  quietly(run: () => void): void {
    this.muted = true;
    try { run(); } finally { this.muted = false; }
  }

  /** Keepalive while in the game. Unlike send(), it does not count as something the player did. */
  ping(): void {
    if (this.state === 'in_game') this.sendPong();
  }

  private handleLoginResponse(packet: InputPacket): void {
    const response = this.protocol.login.parseLoginResponse(packet);

    if (this.protocol.login.isLoginError(response)) {
      // A mistyped password is no fault to report.
      if (!/password/i.test(response.message)) recordFailure('Account login refused');
      this.refuse(response.message);
      return;
    }

    const loginResp = response as LoginResponse;
    this.setState('character_list');
    this.events.onCharacterList?.(
      loginResp.characters,
      loginResp.premiumDays,
      loginResp.motd,
    );
  }

  private fail(failure: ConnectionFailure): void {
    this.lastFailure = failure;
    this.events.onLoginError?.(failure.text);
    this.setState('disconnected');
  }

  private refuse(text: string): void {
    const { classifyRefusal, blockMinutes } = this.protocol.login;
    const refusal = classifyRefusal?.(text) ?? 'final';
    const wait = refusal === 'blocked' && blockMinutes ? ` Wait about ${blockMinutes} minute${blockMinutes === 1 ? '' : 's'}.` : '';
    this.fail({ text: text + wait, refusal });
  }

  /**
   * A broken link closes no socket for minutes. Where the server is known to
   * ping, a long enough silence ends the session here, from its first moment on.
   */
  private watchSilence(): void {
    clearInterval(this.silenceTimer);
    const timeout = this.protocol.config.silenceTimeoutMs;
    const conn = this.gameConn;
    if (this.state !== 'in_game' || timeout === undefined || !conn) return;
    let quiet = 0;
    this.silenceTimer = setInterval(() => {
      quiet = conn.takeHeard() ? 0 : quiet + 1;
      if (quiet >= SILENCE_CHECKS) this.endSilent(conn);
    }, timeout / SILENCE_CHECKS);
  }
  private endSilent(conn: Connection): void {
    conn.disconnect();
    this.lastFailure ??= { text: 'The server stopped answering.' };
    this.setState('disconnected');
    this.events.onDisconnect?.();
  }

  /**
   * Whether the game's line still lives, after the page or its device slept: a dead one ends the session within seconds.
   * `waiting` hears true when the answer takes a while, and false when that is over, with an answer or without.
   */
  checkLine(waiting: (on: boolean) => void): void {
    this.stopLineCheck?.();
    const conn = this.gameConn;
    if (this.state !== 'in_game' || !conn) return;
    const { pingRequest } = this.protocol.config;
    const { slow, dead } = pingRequest === undefined ? LINE_PINGED : LINE_ASKED;
    let steps = 0, heardUntil = 0;
    const timer = setInterval(() => {
      if (++steps === 1) {
        heardUntil = conn.streamPosition;
        if (pingRequest !== undefined) this.askPing(pingRequest);
      } else if (conn.streamPosition !== heardUntil) this.stopLineCheck?.();
      else if (steps > dead) this.endSilent(conn);
      else if (steps === slow) waiting(true);
    }, LINE_STEP_MS);
    this.stopLineCheck = () => {
      clearInterval(timer);
      this.stopLineCheck = null;
      waiting(false);
    };
  }

  /** Nor does it tell a login: without the character list, or the first picture of the game, by then it has hung. */
  private limitLogin(): void {
    clearTimeout(this.answerTimer);
    if (this.state !== 'logging_in' && this.state !== 'entering_game') return;
    this.answerTimer = setTimeout(() => {
      recordFailure('Connection unavailable');
      this.loginConn.disconnect();
      this.gameConn?.disconnect();
      this.fail({ text: 'The server does not answer.', refusal: 'later' });
    }, ATTEMPT_TIMEOUT_MS);
  }

  private setState(state: GameClientState): void {
    // Every road back to `disconnected` requires a fresh login() (which
    // re-supplies credentials), so this choke point can always drop the
    // retained password — error paths and manual disconnects included.
    if (state === 'disconnected') this.password = '';
    this.state = state;
    this.watchSilence();
    this.limitLogin();
    this.stopLineCheck?.();
    this.events.onStateChange?.(state);
  }
}
