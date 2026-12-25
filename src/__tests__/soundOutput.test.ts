// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';

const createMediaElementSource = vi.fn(() => ({ connect: vi.fn() }));
class FakeContext {
  state = 'running';
  destination = {};
  createGain() { return { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() }; }
  createMediaElementSource = createMediaElementSource;
  close() { return Promise.resolve(); }
}
class FakeAudio {
  volume = 1;
  src = '';
  pause() {} load() {} removeAttribute() {}
}
/** Takes a value and is back at full volume a moment later, as on an iPhone. */
class FullAudio extends FakeAudio {
  constructor() {
    super();
    let value = 1;
    Object.defineProperty(this, 'volume', { get: () => value, set: (next: number) => { value = next; queueMicrotask(() => { value = 1; }); } });
  }
}
async function output(audio: typeof FakeAudio) {
  vi.resetModules();
  vi.stubGlobal('Audio', audio);
  vi.stubGlobal('AudioContext', FakeContext);
  const { createSoundOutput } = await import('../lib/jamera/soundOutput');
  await new Promise(done => setTimeout(done, 5));
  return createSoundOutput(false);
}
afterEach(() => { vi.unstubAllGlobals(); createMediaElementSource.mockClear(); });

it('leaves the audio element alone where its own volume works (#892)', async () => {
  const { channels, context } = await output(FakeAudio);
  expect(context).toBeUndefined();
  expect(channels[0].gain).toBeUndefined();
  expect(createMediaElementSource).not.toHaveBeenCalled();
});

it('uses a gain where the element forgets its volume', async () => {
  const { channels } = await output(FullAudio);
  expect(channels[0].gain).toBeDefined();
  expect(createMediaElementSource).toHaveBeenCalledOnce();
});
