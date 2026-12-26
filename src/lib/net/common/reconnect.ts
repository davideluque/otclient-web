// Getting back into the game after an unexpected drop: what went wrong, and
// when to try again. No DOM and no sockets here; the login screen supplies both.

/**
 * What a refusal from the server means for an automatic retry.
 * 'later': it passes by itself (the old session is still being saved).
 * 'turnedAway': too many tries or connections for now. A first login waits for the player, a lost game keeps trying, slowly.
 * 'blocked': trying again now makes it worse; the player decides when.
 * 'final': only the player can fix it (wrong password, ban).
 */
export type RefusalKind = 'later' | 'turnedAway' | 'blocked' | 'final';

/** Sort a version's refusal texts by their first line; servers break some of them over two. */
export function refusalClassifier(temporary: readonly string[], block: string): (message: string) => RefusalKind {
  return (message) => {
    const line = message.split('\n', 1)[0].trim();
    if (line === block) return 'blocked';
    return temporary.includes(line) ? 'later' : 'final';
  };
}

export interface ConnectionFailure {
  /** The server's own text for a refusal, else plain words for the player. */
  readonly text: string;
  /** Set when the server or proxy answered and said no. */
  readonly refusal?: RefusalKind;
}

/**
 * WebSocket close codes the proxy uses, in plain words; null when the code says nothing useful.
 * At a connection limit (1013) the proxy's `reason` is a sentence for the player: it says how long to wait.
 */
export function describeClose(code: number, reason = ''): ConnectionFailure | null {
  switch (code) {
    case 1008: return { text: 'The server does not accept connections from this page.', refusal: 'final' };
    case 1011: return { text: 'The game server is not available right now.', refusal: 'later' };
    case 1012: return { text: 'The server is restarting.', refusal: 'later' };
    case 1013: return {
      text: reason ? `${reason[0].toUpperCase()}${reason.slice(1)}.` : 'Too many connections to the server right now.',
      refusal: 'turnedAway',
    };
    default: return null;
  }
}

/**
 * A restart of the game server takes about 20 seconds: its players should not wait much longer than that.
 * After the first half minute the tries get rarer, or several players in one home use up the proxy's connections.
 */
const DELAYS_MS = [0, 1000, 2000, 4000, 8000, 8000, 8000];
const MAX_DELAY_MS = 15_000;
/** At a limit, a quick try is only refused again. */
const TURNED_AWAY_DELAY_MS = 5000;
/** Wait before the next attempt, after `failed` attempts of the same interruption. */
export function reconnectDelay(failed: number): number {
  return DELAYS_MS[failed] ?? MAX_DELAY_MS;
}

/** No new automatic attempt starts later than this after the drop. */
export const RECONNECT_WINDOW_MS = 120_000;
/**
 * One step of an attempt (account login, or game login) that takes longer has
 * hung. TFS itself waits up to 10 s for the old session to be saved.
 */
export const ATTEMPT_TIMEOUT_MS = 15_000;
/**
 * A session shorter than this continues the previous interruption. Two devices
 * on one account kick each other out, so counting afresh would never end.
 */
export const STABLE_SESSION_MS = 30_000;
/** Without a game action for this long, leave the decision to the player (TFS kicks idle players at 15 minutes). */
export const AWAY_MS = 10 * 60_000;

export type ReconnectStop = 'exhausted' | 'away' | 'blocked';
export interface ReconnectStatus {
  phase: 'idle' | 'waiting' | 'trying' | 'stopped';
  /** Number of the current or next attempt, from 1. */
  attempt: number;
  /** Seconds until the next attempt, while waiting. */
  seconds: number;
  stopped: ReconnectStop | null;
}

export interface ReconnectorOptions {
  /** Start one attempt. Its outcome arrives through entered(), failed() or cancel(). */
  attempt(): void;
  /** Give up a hung attempt. This must lead to failed(). */
  abort(): void;
  changed(status: ReconnectStatus): void;
  /** Milliseconds since the player last did something. */
  idleMs(): number;
  now?: () => number;
}

export function createReconnector(options: ReconnectorOptions) {
  const now = options.now ?? Date.now;
  let phase: ReconnectStatus['phase'] = 'idle';
  let stopped: ReconnectStop | null = null;
  let failures = 0;
  let startedAt: number | null = null;
  let enteredAt = 0;
  let dueAt = 0;
  /** No attempt of our own before this: the last one was turned away at a limit. */
  let notBefore = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function changed(): void {
    options.changed({
      phase, attempt: failures + 1, stopped,
      seconds: phase === 'waiting' ? Math.max(0, Math.ceil((dueAt - now()) / 1000)) : 0,
    });
  }
  function fresh(): void {
    failures = 0;
    startedAt = now();
  }
  function stop(reason: ReconnectStop): void {
    clearTimeout(timer);
    phase = 'stopped';
    stopped = reason;
    changed();
  }
  const outsideWindow = (at: number) => at - (startedAt ?? at) > RECONNECT_WINDOW_MS;
  function schedule(): void {
    if (options.idleMs() > AWAY_MS) { stop('away'); return; }
    dueAt = Math.max(notBefore, now() + reconnectDelay(failures));
    if (outsideWindow(dueAt)) { stop('exhausted'); return; }
    phase = 'waiting';
    stopped = null;
    tick();
  }
  function tick(): void {
    const left = dueAt - now();
    changed();
    clearTimeout(timer);
    // Always through a timer: a drop is reported from inside the client's own state change.
    timer = setTimeout(() => { if (dueAt - now() <= 0) due(); else tick(); }, Math.max(0, Math.min(1000, left)));
  }
  /** The countdown ended, perhaps long ago: a suspended page fires its timers late. */
  function due(): void {
    if (options.idleMs() > AWAY_MS) stop('away');
    else if (outsideWindow(now())) stop('exhausted');
    else begin();
  }
  function begin(): void {
    phase = 'trying';
    stopped = null;
    expectAnswer();
    changed();
    options.attempt();
  }
  function expectAnswer(): void {
    clearTimeout(timer);
    timer = setTimeout(options.abort, ATTEMPT_TIMEOUT_MS);
  }

  return {
    get phase() { return phase; },
    /** The game connection dropped unexpectedly. */
    lost(): void {
      if (startedAt === null || now() - enteredAt >= STABLE_SESSION_MS) fresh();
      else failures++;
      schedule();
    },
    /** The running attempt did not reach the game. */
    failed(refusal?: RefusalKind): void {
      if (phase !== 'trying') return;
      clearTimeout(timer);
      failures++;
      if (refusal === 'blocked') stop('blocked');
      else {
        if (refusal === 'turnedAway') notBefore = now() + TURNED_AWAY_DELAY_MS;
        schedule();
      }
    },
    entered(): void {
      clearTimeout(timer);
      enteredAt = now();
      if (phase === 'idle') return;
      phase = 'idle';
      changed();
    },
    /** The player asked: at once, and with a full set of attempts after a stop. */
    tryNow(): void {
      if (phase === 'stopped') fresh();
      else if (phase !== 'waiting') return;
      begin();
    },
    /** The network or the page came back, so earlier failures say little about the next attempt. */
    wake(): void {
      if (phase !== 'waiting' && (phase !== 'stopped' || stopped === 'blocked')) return;
      if (options.idleMs() > AWAY_MS) { stop('away'); return; }
      fresh();
      if (now() >= notBefore) { begin(); return; }
      phase = 'waiting';
      stopped = null;
      dueAt = notBefore;
      tick();
    },
    /** The attempt reached its next step: the server gets the full time again. */
    progress(): void {
      if (phase !== 'trying') return;
      expectAnswer();
      // Back from the waiting list, whose Cancel button is gone now.
      changed();
    },
    /** The attempt is in the server's waiting list, which has its own countdown. */
    queued(): void {
      if (phase !== 'trying') return;
      clearTimeout(timer);
      changed();
    },
    /** Report the status again: the page's wording depends on more than this. */
    refresh(): void { if (phase !== 'idle') changed(); },
    /** Forget the interruption: logout, another login, or back to the form. */
    cancel(): void {
      clearTimeout(timer);
      startedAt = null;
      if (phase === 'idle') return;
      phase = 'idle';
      changed();
    },
  };
}
