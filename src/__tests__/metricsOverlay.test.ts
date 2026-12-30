// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { saveDeviceSetting } from '../lib/deviceSettings';
import { createMetricsOverlay, createSimpleMetrics } from '../lib/jamera/metricsOverlay';
import { reportMetric, setMetricsSink } from '../lib/jamera/metrics';

afterEach(() => {
  setMetricsSink(null);
  document.body.replaceChildren();
});

describe('metrics bus', () => {
  it('routes reports to the sink and is a no-op without one', () => {
    expect(() => reportMetric('step', 100)).not.toThrow();
    const seen: Array<[string, number]> = [];
    setMetricsSink({ report: (n, ms) => seen.push([n, ms]) });
    reportMetric('step', 180);
    reportMetric('repaint', 6);
    expect(seen).toEqual([['step', 180], ['repaint', 6]]);
  });
});

describe('createMetricsOverlay', () => {
  it('renders the rows after a measured second and cleans up on destroy', () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'performance'] });
    try {
      const overlay = createMetricsOverlay();
      expect(overlay.el.textContent).toContain('fps —');

      // It registered itself as the sink.
      reportMetric('step', 180);
      reportMetric('repaint', 6);
      reportMetric('proxyRtt', 4);
      reportMetric('serverRough', 20);
      reportMetric('proxyBusy', 1);

      // Cross the 1s FPS window.
      for (let i = 0; i < 70; i++) vi.advanceTimersToNextFrame();
      expect(overlay.el.textContent).toMatch(/fps \d+/);
      expect(overlay.el.textContent).toContain('step 180ms');
      expect(overlay.el.textContent).toContain('repaint 6ms');
      expect(overlay.el.textContent).toContain('ping ~24 ms · busy —\nto proxy 4 ms · proxy to server ~20 ms · proxy busy 1 ms');

      overlay.destroy();
      expect(document.body.contains(overlay.el)).toBe(false);
      // Sink detached: further reports go nowhere (no throw).
      expect(() => reportMetric('step', 1)).not.toThrow();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('createSimpleMetrics (#816, #890)', () => {
  /** Shows the readout for `seconds` after what `measure` reported. */
  function readout() {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'performance'] });
    const overlay = createSimpleMetrics();
    return { el: overlay.el, after: (seconds: number) => {
      for (let i = 0; i < seconds * 63; i++) vi.advanceTimersToNextFrame();
      return [...overlay.el.children].filter(line => !(line as HTMLElement).hidden).map(line => line.textContent).join(' · ').replace(/^FPS 6\d · /, '');
    } };
  }
  afterEach(() => { vi.useRealTimers(); saveDeviceSetting('showBusy', false); });

  it('shows the frame rate and the whole way as the ping, and for testers how busy the device is', () => {
    const { el, after } = readout();
    expect([...el.children].map(line => (line as HTMLElement).hidden ? '' : line.textContent)).toEqual(['FPS —', 'Ping —', '']);
    reportMetric('repaint', 6);
    reportMetric('proxyRtt', 7.6);
    expect(after(1.1)).toBe('Ping —'); // Half of the way is no ping.
    reportMetric('serverTurn', 30);
    reportMetric('busyWorst', 9);
    reportMetric('busy', 3);
    expect(after(1)).toBe('Ping 38 ms');
    saveDeviceSetting('showBusy', true);
    expect(after(1)).toBe('Ping 38 ms · Busy 9 ms');
  });

  it('keeps the usual ping through one spike, as one steady number', () => {
    const { after } = readout();
    reportMetric('serverTurn', 30);
    for (const ms of [4, 5, 110, 4]) reportMetric('proxyRtt', ms);
    expect(after(1.1)).toBe('Ping 35 ms');
    expect(after(5)).toBe('Ping 35 ms');
  });

  it('a busy page moves only its own number', () => {
    saveDeviceSetting('showBusy', true);
    const { after } = readout();
    reportMetric('serverTurn', 30);
    for (let i = 0; i < 5; i++) {
      reportMetric('proxyRtt', 5);
      reportMetric('busyWorst', i === 4 ? 85 : 6);
      reportMetric('busy', 3);
    }
    expect(after(1.1)).toBe('Ping 35 ms · Busy 85 ms');
  });

  it('takes an estimate until the real thing is there', () => {
    const { after } = readout();
    reportMetric('proxyRttRough', 9);
    reportMetric('serverRough', 1);
    expect(after(1.1)).toBe('Ping 10 ms');
    reportMetric('proxyRtt', 4);
    expect(after(1)).toBe('Ping 5 ms');
    reportMetric('serverTurn', 31);
    expect(after(1)).toBe('Ping 35 ms');
  });

  it('follows the estimate as soon as it takes over from the real thing', () => {
    const { after } = readout();
    for (let i = 0; i < 5; i++) reportMetric('proxyRtt', 4);
    reportMetric('serverTurn', 31);
    after(6);
    reportMetric('proxyRttRough', 60);
    expect(after(1.1)).toBe('Ping 91 ms');
  });

  it('does not add up two spikes that came at different times', () => {
    const { after } = readout();
    for (const ms of [5, 5, 155]) reportMetric('proxyRtt', ms);
    after(2);
    for (const ms of [30, 30, 120]) reportMetric('serverTurn', ms);
    expect(after(1)).toBe('Ping 35 ms');
  });

  it('forgets numbers that no longer arrive', () => {
    const { after } = readout();
    reportMetric('proxyRtt', 4);
    reportMetric('serverTurn', 31);
    expect(after(16)).toBe('Ping —');
  });
});
