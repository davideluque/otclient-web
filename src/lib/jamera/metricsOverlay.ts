import { setMetricsSink, type MetricName } from './metrics';

/**
 * Dev metrics overlay (Settings → Show frame rate and ping, or ?metrics=1): FPS,
 * walk-step latency, and repaint cost — the decomposition that answers
 * "is the walk lag network/server or phone CPU":
 *
 *   step    = buildMove sent → server confirmation observed
 *             (network round-trip + server tick; Tibia paces steps at
 *             ~400-500ms/tile at base speed, so 'laggy' vs 'normal'
 *             needs this number, not a feeling)
 *   repaint = one full visible-region rebuild on this device
 *
 * The overlay registers as the metrics sink while mounted and runs its
 * own rAF loop for FPS (the renderer only animates while something
 * moves; FPS here measures the device's steady cadence).
 */

export interface MetricsOverlayHandle {
  readonly el: HTMLElement;
  destroy(): void;
}

const ROLLING = 20;

class Rolling {
  private values: number[] = [];
  last = 0;
  push(v: number): void {
    this.last = v;
    this.values.push(v);
    if (this.values.length > ROLLING) this.values.shift();
  }
  avg(): number {
    if (this.values.length === 0) return 0;
    return this.values.reduce((a, b) => a + b, 0) / this.values.length;
  }
  get count(): number { return this.values.length; }
}

export function createMetricsOverlay(parent: HTMLElement = document.body, memory?: () => string): MetricsOverlayHandle {
  const el = document.createElement('div');
  el.className = 'game-metrics';
  el.style.cssText = [
    'position:fixed', 'top:calc(8px + var(--game-inset-top, env(safe-area-inset-top, 0px)))', 'left:50%',
    'transform:translateX(-50%)',
    'background:rgba(0,0,0,0.7)', 'color:#9f9',
    'font:11px/1.5 ui-monospace,monospace', 'padding:4px 10px',
    'border-radius:8px', 'z-index:70', 'pointer-events:none',
    'white-space:pre', 'text-align:left',
  ].join(';');
  parent.appendChild(el);

  const stats: Record<MetricName, Rolling> = {
    step: new Rolling(), repaint: new Rolling(), stepRest: new Rolling(), proxyRtt: new Rolling(), serverTurn: new Rolling(),
    firstPicture: new Rolling(),
  };
  setMetricsSink({ report: (name, ms) => stats[name].push(ms) });

  let frames = 0;
  let fps = 0;
  let windowStart = performance.now();
  let rafId = 0;
  let lastText = '';
  const tick = (): void => {
    frames++;
    const now = performance.now();
    if (now - windowStart >= 1000) {
      fps = Math.round((frames * 1000) / (now - windowStart));
      frames = 0;
      windowStart = now;
      const fmt = (r: Rolling): string =>
        r.count === 0 ? '—' : `${r.last.toFixed(0)}ms (avg ${r.avg().toFixed(0)})`;
      // proxy/server only arrive when the proxy answers the latency probe.
      const net = stats.proxyRtt.count === 0 ? ''
        : `\nnet proxy ${stats.proxyRtt.last.toFixed(0)}ms server ${stats.serverTurn.last.toFixed(0)}ms`;
      const text = `fps ${fps}\nstep ${fmt(stats.step)}\nrepaint ${fmt(stats.repaint)}${net}${memory ? `\n${memory()}` : ''}`;
      if (text !== lastText) {
        lastText = text;
        el.textContent = text;
      }
    }
    rafId = requestAnimationFrame(tick);
  };
  rafId = requestAnimationFrame(tick);
  el.textContent = 'fps —\nstep —\nrepaint —';

  return {
    el,
    destroy: () => {
      cancelAnimationFrame(rafId);
      setMetricsSink(null);
      el.remove();
    },
  };
}

/** The player's readout (Settings): pictures per second and the way to the server and back, in the game's own style. */
export function createSimpleMetrics(parent: HTMLElement = document.body): MetricsOverlayHandle {
  const el = document.createElement('div');
  el.className = 'game-metrics simple';
  el.textContent = '— fps · — ms';
  parent.appendChild(el);
  // The proxy answers the ping itself and says how long the game server takes: together the whole way.
  let proxy: number | null = null, server = 0;
  setMetricsSink({ report: (name, ms) => { if (name === 'proxyRtt') proxy = ms; else if (name === 'serverTurn') server = ms; } });
  let frames = 0, since = performance.now(), frame = 0;
  const tick = (): void => {
    frames++;
    const now = performance.now();
    if (now - since >= 1000) {
      const text = Math.round(frames * 1000 / (now - since)) + ' fps · ' + (proxy === null ? '—' : Math.max(1, Math.round(proxy + server))) + ' ms';
      if (text !== el.textContent) el.textContent = text;
      frames = 0; since = now;
    }
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
  return { el, destroy: () => { cancelAnimationFrame(frame); setMetricsSink(null); el.remove(); } };
}
