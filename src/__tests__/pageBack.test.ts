// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { onPageBack } from '../lib/pageBack';

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

it('restores once per hide even when pageshow comes several frames later or before visibility', () => {
  vi.useFakeTimers();
  const hidden = vi.spyOn(document, 'hidden', 'get');
  const visibility = (value: boolean) => {
    hidden.mockReturnValue(value);
    document.dispatchEvent(new Event('visibilitychange'));
  };
  const show = () => window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
  const draw = vi.fn(), stop = onPageBack(draw);
  try {
    visibility(true);
    visibility(false);
    vi.advanceTimersByTime(100);
    show();
    expect(draw).toHaveBeenCalledOnce();
    visibility(true);
    show();
    expect(draw).toHaveBeenCalledOnce();
    visibility(false);
    expect(draw).toHaveBeenCalledTimes(2);
    window.dispatchEvent(new Event('pagehide'));
    show();
    visibility(false);
    expect(draw).toHaveBeenCalledTimes(3);
  } finally { stop(); }
});

it('accepts a TV relaunch alone and waits for visibility when hidden', () => {
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const draw = vi.fn(), stop = onPageBack(draw);
  try {
    document.dispatchEvent(new Event('webOSRelaunch'));
    expect(draw).toHaveBeenCalledOnce();
    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event('webOSRelaunch'));
    expect(draw).toHaveBeenCalledOnce();
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(draw).toHaveBeenCalledTimes(2);
  } finally { stop(); }
});
