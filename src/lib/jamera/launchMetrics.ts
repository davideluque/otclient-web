/**
 * The metrics readout's launch flag (`?metrics=1`, `tv:play -- --metrics`)
 * applies to one launch only (#692).
 *
 * On the TV, launching the app while it is still open (from the home
 * screen, `tv:launch`, or resume) does not load a new page: webOS fires
 * `webOSRelaunch` on the page already open, with the new launch's params.
 * The old page kept `metrics=1` in its address, so one launch with
 * `--metrics` left the readout on for every later start, and for any reload
 * of that page. Each relaunch now replaces the flag with what that launch
 * asked for and shows the readout as that launch decides: on with the flag,
 * otherwise the saved Settings → Show frame rate and ping choice (deviceSettings.ts).
 */
import { metricsForLaunch, saveDeviceSetting } from '../deviceSettings';

/** `href` with `metrics=1` present exactly when `on`. */
export function withLaunchMetrics(href: string, on: boolean): string {
  const url = new URL(href);
  if (on) url.searchParams.set('metrics', '1');
  else url.searchParams.delete('metrics');
  return url.href;
}

/** Whether a webOS launch's params ask for metrics (as destination.js reads them). */
export function launchAsksForMetrics(detail: unknown): boolean {
  return String((detail as { metrics?: unknown } | null | undefined)?.metrics) === 'true';
}

export interface LaunchMetricsOptions {
  /** The page's own `metrics` param (`?metrics=1` / `0`), or null. */
  initial: string | null;
  /** Listen for webOS relaunches (TV only). */
  tv: boolean;
  /** Whether the game world is showing (the readout exists only in game). */
  inGame(): boolean;
  setVisible(on: boolean): void;
  /** A relaunch set the flag (on) or cleared it (off). */
  onRequested?(on: boolean): void;
  target?: Document;
}

export interface LaunchMetricsHandle {
  /** Whether the current launch's flag asked for metrics. */
  readonly requested: boolean;
  /** Game entry: show the readout as the current launch decides. */
  enterGame(): void;
  /** Settings → Show frame rate and ping: the player's choice, saved on the device. */
  setByPlayer(on: boolean): void;
  destroy(): void;
}

export function bindLaunchMetrics(opts: LaunchMetricsOptions): LaunchMetricsHandle {
  const target = opts.target ?? document;
  let flag = opts.initial;

  const relaunch = (event: Event): void => {
    const asks = launchAsksForMetrics((event as CustomEvent).detail);
    flag = asks ? '1' : null;
    try {
      history.replaceState(history.state, '', withLaunchMetrics(location.href, asks));
    } catch { /* The address only matters for a later reload. */ }
    if (opts.inGame()) opts.setVisible(metricsForLaunch(flag));
    opts.onRequested?.(asks);
  };
  if (opts.tv) target.addEventListener('webOSRelaunch', relaunch);

  return {
    get requested() { return flag === '1'; },
    enterGame: () => opts.setVisible(metricsForLaunch(flag)),
    setByPlayer: (on) => {
      saveDeviceSetting('showMetrics', on);
      opts.setVisible(on);
    },
    destroy: () => target.removeEventListener('webOSRelaunch', relaunch),
  };
}
