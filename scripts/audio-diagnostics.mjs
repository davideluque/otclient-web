import {readMockFrames} from './mock-frames.mjs';

// Keep the timeline in Playwright so a lost game document cannot erase it.
export async function observeMockMusic(page, use, info) {
  const since = Date.now();
  const timeline = [];
  const moods = [];
  function record(event, details = {}) {
    timeline.push({ms: Date.now() - since, event, ...details});
  }
  await page.exposeFunction('reportMockMusic', record);
  await page.addInitScript(() => {
    window.readMockMusicState = () => {
      const world = window.jameraWorld;
      return {
        position: world ? [world.playerX, world.playerY, world.playerZ] : null,
        visibility: document.visibilityState,
        active: navigator.userActivation?.isActive,
        everActive: navigator.userActivation?.hasBeenActive,
        startup: document.querySelector('[role=alert]')?.textContent,
      };
    };
    function report(event, details = {}) {
      void window.reportMockMusic(event, {...window.readMockMusicState(), ...details}).catch(() => {});
    }
    report('document started', {navigation: performance.getEntriesByType('navigation')[0]?.type});
    for (const event of ['pagehide', 'tv-world-ready', 'tv-world-left']) {
      window.addEventListener(event, () => report(event));
    }
    document.addEventListener('visibilitychange', () => report('visibilitychange'));
    document.addEventListener('keydown', event => {
      if (!event.repeat && ['Shift', 'ArrowRight'].includes(event.key)) report('key', {key: event.key});
    });
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      const result = play.call(this);
      if (this instanceof HTMLAudioElement) {
        const url = new URL(this.src, document.baseURI);
        const source = url.protocol === 'data:' ? 'gesture primer' : url.pathname + url.search;
        report('play requested', {source});
        result.then(() => report('playing', {source}), error => report('play rejected', {source, reason: error.name}));
      }
      return result;
    };
  });
  page.on('framenavigated', frame => {
    if (frame === page.mainFrame()) record('document', {path: new URL(frame.url()).pathname});
  });
  page.on('pageerror', error => record('page error', {message: error.message}));
  page.on('console', message => {
    if (/\[vite\].*reload/i.test(message.text())) record('Vite reload', {message: message.text()});
  });
  page.on('requestfailed', request => record('request failed', {
    path: new URL(request.url()).pathname, reason: request.failure()?.errorText,
  }));
  page.on('request', request => {
    const url = new URL(request.url());
    if (!url.pathname.endsWith('/silence.mp3')) return;
    const mood = url.searchParams.get('mood');
    moods.push(mood);
    record('stream request', {mood});
  });
  page.on('response', response => {
    const url = new URL(response.url());
    if (url.pathname.includes('/audio/')) record('response', {path: url.pathname + url.search, status: response.status()});
  });
  page.on('websocket', socket => {
    if (new URL(socket.url()).pathname !== '/game') return;
    record('game socket opened');
    socket.on('close', () => record('game socket closed'));
    // The reserved mock account sends a full map (0x64) for the east step.
    const read = readMockFrames(frame => {
      if (frame[0] === 0x64 && frame.length >= 6) {
        record('mock full map', {position: [frame.readUInt16LE(1), frame.readUInt16LE(3), frame[5]]});
      }
    });
    socket.on('framereceived', ({payload}) => { if (Buffer.isBuffer(payload)) read(payload); });
  });
  await use(moods);
  if (info.status !== info.expectedStatus && !page.isClosed()) {
    const state = await page.evaluate(() => window.readMockMusicState?.()).catch(() => null);
    if (state) record('assertion failed', state);
  }
  const entries = timeline.length <= 60 ? timeline : [
    ...timeline.slice(0, 20), {omitted: timeline.length - 60}, ...timeline.slice(-40),
  ];
  const report = JSON.stringify(entries, null, 2);
  if (info.status !== info.expectedStatus) console.log('Mock music timeline', JSON.stringify(entries));
  await info.attach('mock-music-timeline', {body: report, contentType: 'application/json'});
}
