/**
 * Playtest mode (?playtest=1): on game entry the client posts a checklist
 * of merged fixes to a local "Playtest" chat tab, records the
 * measurements each check needs, and saves the player's `/pt` verdicts —
 * all streamed to the proxy's /playtest sink, which writes
 * .local/playtest/results.jsonl on the host for an engineer to read
 * (npm run playtest:report).
 *
 * Off by default. When off, startPlaytest returns null: no timers, no
 * listeners, no observers, and every hook in main.ts is a `?.` no-op.
 */
import { DEFAULT_CHANNEL_ID, PLAYTEST_CHANNEL_ID, type ChatManager } from '../chat/ChatManager';
import type { GameWorld } from '../GameWorld';
import { battleCandidates } from '../jamera/battleBinding';
import type { CombatBindingHandle } from '../jamera/combatBinding';
import { liveAnimationStats, liveViewCells, setForwardStepObserver } from '../jamera/renderer';
import { computePlayerAmbient, loadBrightness, loadLightMode } from '../lighting';
import type { TextMessageKind } from '../net/common/types';
import { setConfirmStepObserver, setServerStepObserver, type ConfirmStepResult } from '../render/motion/prewalk';
import { setFluidPatternObserver } from '../tileRenderer';
import { checklistLines, checksFor } from './checks';
import { parsePlaytestCommand } from './command';
import { createFastwalkTracker, createFollowTracker, createTapTracker, summarizeBattle, summarizeBlack, summarizeFrames } from './instruments';
import { createLatencyWindow, LATENCY_WINDOW_MS, type ProxySample } from './latency';
import { createPlaytestRecorder, playtestEndpoint, type PlaytestRecorder } from './recorder';
import { observeMetrics } from '../jamera/metrics';
import {
  createFrameSpans, createLongFrameTracker, setFrameSpans, type FrameSpans, type LongFrameTracker,
} from '../frameSpans';

export { PLAYTEST_CHANNEL_ID };
const SENDER = 'Playtest';
/** Game-message kind shown green in the overlay. */
const OVERLAY_INFO = 'infoDescription';

const TURN_WINDOW_MS = 5000;
const IDLE_WINDOW_MS = 10_000;
const POLL_MS = 1000;
const BLACK_GAP_MS = 5000;
const BLACK_MAX_EVENTS = 200;
/** Long-frame events per game entry, so a stalled device cannot flood the sink. */
const LONG_FRAME_MAX_EVENTS = 1000;

export interface PlaytestStartOptions {
  proxyUrl: string | null | undefined;
  tv: boolean;
  gamepad: boolean;
  fetchImpl?: typeof fetch;
}

export interface PlaytestGameContext {
  world: GameWorld;
  chat: {
    manager: ChatManager;
    showGameMessage(messageClass: TextMessageKind, text: string): void;
  };
  battleVisible: () => boolean;
  combat?: Pick<CombatBindingHandle, 'targetId' | 'followId'>;
  metricsParam: boolean;
  metricsOverlayVisible: boolean;
}

export interface Playtest {
  readonly recorder: PlaytestRecorder;
  enterGame(ctx: PlaytestGameContext): void;
  leaveGame(): void;
  /** Every walk-controller tick: the held direction and which input holds it. */
  sampleHeld(dir: number | null, source: string): void;
  /** A walk packet left the client. */
  stepSent(): void;
  /** The walk controller held a due move back (fixed gate label). */
  walkBlocked(gate: string): void;
  /** Handle chat input; true when consumed (never sent to the server). */
  handleChat(text: string): boolean;
  /** A proxy probe answer (metrics mode): feeds the latency breakdown. */
  proxyLatency(sample: ProxySample): void;
  /** The way to the proxy and back, from the lag worker (metrics mode). */
  proxyRtt(ms: number): void;
  /** A TV relaunch turned the metrics flag on or off: start or stop long-frame attribution. */
  metricsRequested(on: boolean): void;
}

export function startPlaytest(params: URLSearchParams, opts: PlaytestStartOptions): Playtest | null {
  if (params.get('playtest') !== '1' || !opts.proxyUrl) return null;
  const endpoint = playtestEndpoint(opts.proxyUrl);
  if (!endpoint) return null;
  const recorder = createPlaytestRecorder(endpoint, { fetchImpl: opts.fetchImpl });
  recorder.record('session', 'start', {
    tv: opts.tv,
    gamepad: opts.gamepad,
    coarse: typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches,
    w: window.innerWidth,
    h: window.innerHeight,
    dpr: window.devicePixelRatio,
  });

  let game: {
    ctx: PlaytestGameContext; stop: () => void; tap: ReturnType<typeof createTapTracker>;
    setMetrics: (on: boolean) => void;
    follow: ReturnType<typeof createFollowTracker>;
    latency: ReturnType<typeof createLatencyWindow>;
  } | null = null;

  const post = (manager: ChatManager, text: string): void => {
    manager.handleMessage({
      senderName: SENDER,
      messageType: 'channel',
      channelId: PLAYTEST_CHANNEL_ID,
      text,
      timestamp: Date.now(),
    });
  };
  const postChecklist = (manager: ChatManager): void => {
    for (const line of checklistLines(opts.tv)) post(manager, line);
  };

  let spokenNoteShown = false;
  const handleChat = (text: string): boolean => {
    if (!game) return false;
    const { manager } = game.ctx.chat;
    const inPlaytestTab = manager.activeChannelId === PLAYTEST_CHANNEL_ID;
    const cmd = parsePlaytestCommand(text, inPlaytestTab);
    if (!cmd) {
      // Plain text in the Playtest tab is spoken like in Default; say so once.
      if (inPlaytestTab && !spokenNoteShown) {
        spokenNoteShown = true;
        post(manager, 'Plain text typed here is spoken to the game, like in the Default tab. Start a line with a check id (tap ok) or /pt to record a result.');
      }
      return false;
    }
    if (cmd.kind === 'list') {
      postChecklist(manager);
    } else if (cmd.kind === 'verdict') {
      recorder.record(cmd.check, 'verdict', cmd.note ? { ok: cmd.ok, note: cmd.note } : { ok: cmd.ok });
      recorder.flush();
      const ack = `Saved: ${cmd.check} ${cmd.ok ? 'ok' : 'bad'}${cmd.note ? ` (${cmd.note})` : ''}`;
      post(manager, ack);
      game.ctx.chat.showGameMessage(OVERLAY_INFO, ack);
    } else if (cmd.kind === 'unknown-check') {
      const hint = `Unknown check "${cmd.id}". Checks: ${checksFor(opts.tv).map((c) => c.id).join(', ')}.`;
      post(manager, hint);
      game.ctx.chat.showGameMessage(OVERLAY_INFO, hint);
    } else {
      const hint = 'Type /pt <check> ok, or /pt <check> bad <what you saw>. /pt lists the checks.';
      post(manager, hint);
      game.ctx.chat.showGameMessage(OVERLAY_INFO, hint);
    }
    return true;
  };

  const enterGame = (ctx: PlaytestGameContext): void => {
    leaveGame();
    const { world } = ctx;
    const timers: Array<ReturnType<typeof setInterval>> = [];
    let rafId = 0;

    // Checklist in its own tab. Default stays selected so the first thing a
    // player types still reaches the game; the overlay line points here.
    const { manager } = ctx.chat;
    manager.addChannel(PLAYTEST_CHANNEL_ID, SENDER);
    postChecklist(manager);
    manager.setActiveChannel(DEFAULT_CHANNEL_ID);
    manager.setLocalCommandHandler(handleChat);
    ctx.chat.showGameMessage(OVERLAY_INFO,
      'Playtest mode: open the Playtest tab for the checklist. Results are saved on the host to .local/playtest/results.jsonl');

    recorder.record('metrics', 'boot', {
      tv: opts.tv, metricsParam: ctx.metricsParam, overlayVisible: ctx.metricsOverlayVisible,
    });

    // tap: one event per press (see createTapTracker).
    let lastHeldAt = -Infinity;
    const tap = createTapTracker({
      steps: () => world.selfSteps,
      emit: (data) => recorder.record('tap', 'tap', data),
    });

    // turn: how prewalk reconciled each confirmation (and predictions
    // the server never walked), in 5 s windows.
    const turn: Record<ConfirmStepResult, number> = { match: 0, replaced: 0, glide: 0, flush: 0, expire: 0 };
    setConfirmStepObserver((result) => { turn[result]++; });
    timers.push(setInterval(() => {
      if (turn.match + turn.replaced + turn.glide + turn.flush + turn.expire === 0) return;
      recorder.record('turn', 'turn', { ...turn });
      turn.match = turn.replaced = turn.glide = turn.flush = turn.expire = 0;
    }, TURN_WINDOW_MS));

    // blood: the pattern drawn for each splash/fluid, once per (item, subtype).
    const fluidsSeen = new Set<string>();
    setFluidPatternObserver((itemId, subtype, pattern) => {
      const key = `${itemId}:${subtype}`;
      if (fluidsSeen.has(key) || fluidsSeen.size >= 200) return;
      fluidsSeen.add(key);
      recorder.record('blood', 'fluid', { itemId, subtype, pattern });
    });

    // fastwalk: moves of other creatures that arrive before the step time is over.
    const fastwalk = createFastwalkTracker((data) => recorder.record('fastwalk', 'step', data));
    setForwardStepObserver((step) => fastwalk.step(step));

    // follow: server-driven self steps per follow/chase run; a send ends the run.
    const follow = createFollowTracker((data) => recorder.record('follow', 'run', data));
    setServerStepObserver((startAt, stepMs) => follow.step(startAt, stepMs));
    timers.push(setInterval(() => follow.end(performance.now(), false), POLL_MS));

    // latency: which hop costs a step's delay (src/lib/playtest/latency.ts),
    // in 10 s windows: proxy probe answers, walk-from-rest confirmations and
    // every frame, walking or not.
    const latency = createLatencyWindow();
    const unobserve = observeMetrics({ report: (name, ms) => { if (name === 'stepRest') latency.step(ms); } });
    let latencyStart = performance.now();
    timers.push(setInterval(() => {
      const now = performance.now();
      const data = latency.take(now - latencyStart);
      latencyStart = now;
      if (data && !document.hidden) recorder.record('latency', 'window', data);
    }, LATENCY_WINDOW_MS));

    // longframe (#690, metrics mode): each frame ≥ 50 ms with the time
    // every subsystem spent since the previous frame (src/lib/frameSpans.ts).
    // A TV relaunch can switch metrics mid-game (#692): setMetrics follows.
    let spans: FrameSpans | null = null;
    let longFrames: LongFrameTracker | null = null;
    const setMetrics = (on: boolean): void => {
      if (on === (spans !== null)) return;
      spans = on ? createFrameSpans() : null;
      longFrames = spans ? createLongFrameTracker(spans) : null;
      setFrameSpans(spans);
    };
    setMetrics(ctx.metricsParam);
    const memory = (performance as { memory?: { usedJSHeapSize: number } }).memory;
    let longFrameEvents = 0;

    // idle: frame cadence and animated scenery over 10 s windows standing still.
    let frames: number[] = [];
    let lastFrame = performance.now();
    const frame = (now: number): void => {
      frames.push(now - lastFrame);
      latency.frame(now - lastFrame);
      const long = longFrames?.frame(now - lastFrame, memory?.usedJSHeapSize ?? 0);
      if (long && !document.hidden && longFrameEvents < LONG_FRAME_MAX_EVENTS) {
        longFrameEvents++;
        recorder.record('latency', 'longframe', long);
      }
      lastFrame = now;
      rafId = requestAnimationFrame(frame);
    };
    rafId = requestAnimationFrame((now) => {
      lastFrame = now;
      longFrames?.frame(0, memory?.usedJSHeapSize ?? 0); // drop game-entry work
      rafId = requestAnimationFrame(frame);
    });
    const position = (): string => `${world.playerX},${world.playerY},${world.playerZ},${world.selfSteps}`;
    let windowStart = performance.now();
    let windowPos = position();
    timers.push(setInterval(() => {
      const now = performance.now();
      const still = position() === windowPos && lastHeldAt < windowStart && !document.hidden;
      if (still && frames.length > 0) {
        recorder.record('idle', 'idle', { ...summarizeFrames(frames, now - windowStart), ...liveAnimationStats() });
      }
      frames = [];
      windowStart = now;
      windowPos = position();
    }, IDLE_WINDOW_MS));

    // battle + night + black: polled once a second, recorded on change.
    let battleKey = '';
    let lightKey = '';
    let blackKey = '';
    let unpaintedBefore = false;
    let blackAt = -Infinity;
    let blackEvents = 0;
    timers.push(setInterval(() => {
      const view = liveViewCells();
      if (view) {
        const data = summarizeBlack(view.cells);
        const unpainted = (data.unpainted as number) > 0;
        // Unpainted on two polls in a row outlasts the 300 ms repaint throttle.
        const stuck = unpainted && unpaintedBefore;
        unpaintedBefore = unpainted;
        const key = JSON.stringify(data);
        const now = performance.now();
        if ((stuck || ((data.missing as number) > 0 && key !== blackKey))
          && now - blackAt >= BLACK_GAP_MS && blackEvents < BLACK_MAX_EVENTS) {
          recorder.record('black', 'cells', {
            ...data, stuck, pendingMs: Math.round(view.pendingMs), z: world.playerZ, light: world.worldLight.level,
          });
          blackKey = key;
          blackAt = now;
          blackEvents++;
        }
      }

      const offsets = battleCandidates(world, ctx.combat).flatMap((entry) => {
        const c = world.getCreature(entry.id);
        return c ? [{ id: c.id, dx: c.x - world.playerX, dy: c.y - world.playerY, dz: c.z - world.playerZ }] : [];
      });
      const key = offsets.map((o) => o.id).sort((a, b) => a - b).join(',') + `@${world.playerZ}`;
      if (key !== battleKey) {
        battleKey = key;
        recorder.record('battle', 'battle', { ...summarizeBattle(offsets), visible: ctx.battleVisible() });
      }
      const { level, color } = world.worldLight;
      const mode = loadLightMode();
      const brightness = loadBrightness();
      const lk = `${level}:${color}:${mode}:${brightness}`;
      if (lk !== lightKey) {
        lightKey = lk;
        const ambient = computePlayerAmbient(level, color, mode, brightness);
        recorder.record('night', 'light', {
          level, color, mode, brightness, ambient,
          ambientHex: `#${ambient.toString(16).padStart(6, '0')}`,
        });
      }
    }, POLL_MS));

    game = {
      ctx,
      setMetrics,
      follow,
      latency,
      tap: {
        sample: (dir, source, now) => {
          if (dir !== null) lastHeldAt = now;
          tap.sample(dir, source, now);
        },
        sent: () => tap.sent(),
        blocked: (gate) => tap.blocked(gate),
      },
      stop: () => {
        for (const t of timers) clearInterval(t);
        unobserve();
        cancelAnimationFrame(rafId);
        setMetrics(false);
        setConfirmStepObserver(null);
        setFluidPatternObserver(null);
        setForwardStepObserver(null);
        setServerStepObserver(null);
        follow.end(performance.now(), true);
        manager.setLocalCommandHandler(null);
        recorder.flush();
      },
    };
  };

  function leaveGame(): void {
    game?.stop();
    game = null;
  }

  return {
    recorder,
    enterGame,
    leaveGame,
    sampleHeld: (dir, source) => game?.tap.sample(dir, source, performance.now()),
    stepSent: () => { game?.tap.sent(); game?.follow.end(performance.now(), true); },
    walkBlocked: (gate) => game?.tap.blocked(gate),
    handleChat,
    proxyLatency: (sample) => game?.latency.proxy(sample),
    proxyRtt: (ms) => game?.latency.rtt(ms),
    metricsRequested: (on) => game?.setMetrics(on),
  };
}
