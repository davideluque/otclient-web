import { createLagReadout } from './lagReadout';
import { deviceSetting } from '../deviceSettings';
import { setMetricsSink, type MetricName } from './metrics';

/**
 * Dev metrics overlay (Settings → Show FPS and ping, or ?metrics=1): FPS,
 * walk-step latency, and repaint cost — the decomposition that answers
 * "is the walk lag network/server or phone CPU":
 *
 *   step    = buildMove sent → server confirmation observed
 *             (network round-trip + server tick; Tibia paces steps at
 *             ~400-500ms/tile at base speed, so 'laggy' vs 'normal'
 *             needs this number, not a feeling)
 *   repaint = one full visible-region rebuild on this device
 *   ping    = the way to the game server and back, with its parts
 *   busy    = how long this page's main thread leaves things waiting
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

/** On the big screen it stands under the map: the battle list makes room (tv.css). */
const markShown = (on: boolean, line = false): void => {
  document.documentElement.classList.toggle('metrics-shown', on);
  document.documentElement.classList.toggle('metrics-line', on && line);
};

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
  markShown(true);

  const stats: Partial<Record<MetricName, Rolling>> & { step: Rolling; repaint: Rolling } = {
    step: new Rolling(), repaint: new Rolling(),
  };
  const lag = createLagReadout();
  setMetricsSink({ report: (name, ms) => { stats[name]?.push(ms); lag.report(name, ms); } });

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
      const text = `fps ${fps}\nstep ${fmt(stats.step)}\nrepaint ${fmt(stats.repaint)}`
        + `\nping ${lag.ping()} · busy ${lag.busy() ?? '—'}\n${lag.parts()}${memory ? `\n${memory()}` : ''}`;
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
      markShown(false);
    },
  };
}

/**
 * The player's readout (Settings), in the game's own style: pictures per second, and the way to the server and back.
 * A row each, with the name at the left and one number at the right of a box that keeps its width: nothing moves while
 * the numbers change (#1226). For testers also how long this device leaves things waiting (#961).
 */
export function createSimpleMetrics(parent: HTMLElement = document.body): MetricsOverlayHandle {
  const el = document.createElement('div');
  el.className = 'game-metrics simple';
  const row = (name: string) => {
    const line = el.appendChild(document.createElement('div')), value = document.createElement('b');
    value.textContent = '—';
    line.append(name + ' ', value);
    return { line, set: (text: string) => { if (value.textContent !== text) value.textContent = text; } };
  };
  const fps = row('FPS'), ping = row('Ping'), busy = row('Busy');
  busy.line.hidden = true;
  parent.appendChild(el);
  markShown(true, true);
  const lag = createLagReadout();
  setMetricsSink(lag);
  let frames = 0, since = performance.now(), frame = 0;
  const tick = (): void => {
    frames++;
    const now = performance.now();
    if (now - since >= 1000) {
      fps.set(String(Math.round(frames * 1000 / (now - since))));
      ping.set(lag.steadyPing());
      const waits = deviceSetting('showBusy') ? lag.worstBusy() : null;
      busy.line.hidden = waits === null;
      if (waits !== null) busy.set(waits);
      frames = 0; since = now;
    }
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
  return { el, destroy: () => { cancelAnimationFrame(frame); setMetricsSink(null); el.remove(); markShown(false); } };
}
