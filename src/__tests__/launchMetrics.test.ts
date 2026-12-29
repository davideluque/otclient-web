// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from 'vitest';
import { bindLaunchMetrics, launchAsksForMetrics, withLaunchMetrics } from '../lib/jamera/launchMetrics';
import { createMetricsOverlay, type MetricsOverlayHandle } from '../lib/jamera/metricsOverlay';
import { setMetricsSink } from '../lib/jamera/metrics';
import { resetDeviceSettingCache, saveDeviceSetting } from '../lib/deviceSettings';

let overlay: MetricsOverlayHandle | null = null;
let inGame = true;

function setVisible(on: boolean): void {
  if (on && !overlay) overlay = createMetricsOverlay(document.body);
  else if (!on && overlay) { overlay.destroy(); overlay = null; }
}

function bind(initial: string | null, tv = true) {
  return bindLaunchMetrics({ initial, tv, inGame: () => inGame, setVisible });
}

function relaunch(detail?: Record<string, unknown>): void {
  document.dispatchEvent(new CustomEvent('webOSRelaunch', { detail }));
}

const readout = (): Element | null => document.querySelector('.game-metrics');

afterEach(() => {
  setVisible(false);
  setMetricsSink(null);
  inGame = true;
  localStorage.clear();
  resetDeviceSettingCache('showMetrics');
  history.replaceState(null, '', '/play.html');
  document.body.replaceChildren();
});

describe('launch metrics flag (#692)', () => {
  it('sets or removes only the metrics param', () => {
    expect(withLaunchMetrics('http://tv/play.html?tv=1&metrics=1&playtest=1', false))
      .toBe('http://tv/play.html?tv=1&playtest=1');
    expect(withLaunchMetrics('http://tv/play.html?tv=1', true)).toBe('http://tv/play.html?tv=1&metrics=1');
  });

  it('reads the webOS launch param the way the shell does', () => {
    expect(launchAsksForMetrics({ metrics: true })).toBe(true);
    expect(launchAsksForMetrics({ metrics: 'true' })).toBe(true);
    expect(launchAsksForMetrics({ metrics: false })).toBe(false);
    expect(launchAsksForMetrics({})).toBe(false);
    expect(launchAsksForMetrics(undefined)).toBe(false);
  });

  it('shows no readout on a normal start once it is switched off', () => {
    saveDeviceSetting('showMetrics', false);
    const metrics = bind(null);
    metrics.enterGame();
    expect(readout()).toBeNull();
    metrics.destroy();
  });

  it('hides the readout when the open app is relaunched without --metrics', () => {
    saveDeviceSetting('showMetrics', false);
    history.replaceState(null, '', '/play.html?tv=1&metrics=1');
    const metrics = bind('1');
    metrics.enterGame();
    expect(readout()).not.toBeNull();

    relaunch({ origin: 'http://host:5173' });
    expect(readout()).toBeNull();
    expect(metrics.requested).toBe(false);
    // A later reload of this page must not bring it back.
    expect(location.search).toBe('?tv=1');
    metrics.enterGame();
    expect(readout()).toBeNull();
    metrics.destroy();
  });

  it('reports each relaunch flag so long-frame timing can follow it (#690)', () => {
    const seen: boolean[] = [];
    const metrics = bindLaunchMetrics({ initial: null, tv: true, inGame: () => inGame, setVisible, onRequested: (on) => seen.push(on) });
    relaunch({ metrics: true });
    relaunch({});
    expect(seen).toEqual([true, false]);
    metrics.destroy();
  });

  it('shows the readout when the open app is relaunched with --metrics', () => {
    saveDeviceSetting('showMetrics', false);
    const metrics = bind(null);
    metrics.enterGame();
    relaunch({ metrics: true });
    expect(readout()).not.toBeNull();
    expect(new URLSearchParams(location.search).get('metrics')).toBe('1');
    relaunch({});
    expect(readout()).toBeNull();
    metrics.destroy();
  });

  it('waits for game entry when relaunched with --metrics on the login screen', () => {
    inGame = false;
    const metrics = bind(null);
    relaunch({ metrics: true });
    expect(readout()).toBeNull();
    inGame = true;
    metrics.enterGame();
    expect(readout()).not.toBeNull();
    metrics.destroy();
  });

  it('keeps a readout the player turned on in Settings across a relaunch', () => {
    const metrics = bind(null);
    metrics.enterGame();
    metrics.setByPlayer(true);
    relaunch({ metrics: false });
    expect(readout()).not.toBeNull();
    metrics.destroy();
  });

  it('follows the saved choice again when the open app is relaunched without --metrics', () => {
    const metrics = bind('1');
    metrics.enterGame();
    metrics.setByPlayer(false);
    relaunch({ metrics: true });
    expect(readout()).not.toBeNull();
    relaunch({ metrics: false });
    expect(readout()).toBeNull();
    metrics.destroy();
  });

  it('lets Settings turn off a readout the launch flag turned on, and saves only that choice', () => {
    const metrics = bind('1');
    metrics.enterGame();
    expect(localStorage.getItem('otclient.settings.device.showMetrics')).toBeNull();
    metrics.setByPlayer(false);
    expect(readout()).toBeNull();
    expect(localStorage.getItem('otclient.settings.device.showMetrics')).toBe('false');
    metrics.destroy();
  });

  it('ignores relaunch events off the TV', () => {
    const metrics = bind('1', false);
    metrics.enterGame();
    relaunch({});
    expect(readout()).not.toBeNull();
    metrics.destroy();
  });
});
