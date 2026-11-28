// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { watchTVResume } from '../lib/tv/resume';
import type { GameClient } from '../lib/net/common/GameClient';

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it('keeps a live session after host and existing game socket both answer', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true}));
  let inbound: () => void = () => {};
  const disconnect = vi.fn();
  const client = {getState:() => 'in_game',disconnect,getDispatcher:() => ({
    nextFrame(cb: () => void) { inbound = cb; return () => {}; },
  })} as unknown as GameClient;
  const stop = watchTVResume(() => client);
  try {
    document.dispatchEvent(new Event('webOSRelaunch'));
    inbound();
    await vi.advanceTimersByTimeAsync(15000);
    expect(fetch).toHaveBeenCalledOnce();
    expect(disconnect).not.toHaveBeenCalled();
    expect(document.querySelector('.tv-resume-status')).toBeNull();
  } finally { stop(); }
});

