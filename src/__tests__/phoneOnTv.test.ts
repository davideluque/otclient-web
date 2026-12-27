// @vitest-environment happy-dom
// "On a TV" with only a phone and a controller (#1018): the page gets the size of a TV's.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const USUAL = 'width=device-width, initial-scale=1.0';
let finger = true, roomy = true;
beforeEach(() => {
  finger = roomy = true;
  localStorage.clear();
  vi.resetModules();
  vi.stubGlobal('matchMedia', (query: string) => ({ get matches() { return query.includes('coarse') ? finger : roomy; }, addEventListener() {}, removeEventListener() {} }));
  document.head.innerHTML = `<meta name="viewport" content="${USUAL}">`;
});
afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); document.head.replaceChildren(); localStorage.clear(); });

const content = () => document.querySelector<HTMLMetaElement>('meta')!.content;
function shape(width: number, height: number, screen = { width: 393, height: 852 }) {
  vi.stubGlobal('innerWidth', width); vi.stubGlobal('innerHeight', height); vi.stubGlobal('devicePixelRatio', 3); vi.stubGlobal('screen', screen);
}
async function start() {
  const { savePlayStyle } = await import('../lib/playStyle'), phone = await import('../lib/phoneOnTv'), { hasSizes } = await import('../lib/screenLayout');
  const stop = phone.bindPhoneOnTv();
  return { savePlayStyle, hasSizes, stop, ...phone };
}

it('makes the page as wide as that of a TV, and never too low for a window', async () => {
  const { pageWidth } = await start();
  for (const [width, height] of [[852, 393], [852, 340], [667, 375], [915, 412], [1180, 820], [393, 852]]) {
    const page = pageWidth(width, height);
    expect(page).toBeGreaterThanOrEqual(1280);
    expect(page * height / width).toBeGreaterThanOrEqual(620);
  }
  expect(pageWidth(667, 375)).toBe(1280);
});

it('does so only when it is chosen, and gives the phone its own view back', async () => {
  shape(852, 393);
  const { savePlayStyle, hasSizes, stop, pixelRatio } = await start();
  expect([content(), hasSizes(), pixelRatio()]).toEqual([USUAL, false, 3]);
  savePlayStyle('tv');
  expect(content()).toMatch(/^width=1345, .*viewport-fit=cover/);
  expect(hasSizes()).toBe(true);
  // The browser lays the page out anew. It has the same shape, and as many pixels as the screen.
  shape(1345, 620);
  window.dispatchEvent(new Event('resize'));
  expect(content()).toMatch(/^width=1345,/);
  expect(pixelRatio()).toBeCloseTo(3 * 852 / 1345);
  savePlayStyle('phone-controller');
  expect([content(), hasSizes()]).toEqual([USUAL, false]);
  savePlayStyle('tv');
  stop();
  expect(content()).toBe(USUAL);
});

it('follows the bars of the browser, but not the keyboard on the screen', async () => {
  shape(852, 393);
  const { savePlayStyle } = await start();
  savePlayStyle('tv');
  const field = document.body.appendChild(document.createElement('input'));
  field.focus();
  shape(1345, 300);
  window.dispatchEvent(new Event('resize'));
  expect(content()).toMatch(/^width=1345,/);
  field.blur();
  shape(1345, 537); // The bars of the browser are back.
  window.dispatchEvent(new Event('resize'));
  expect(content()).toMatch(/^width=1553,/);
});

it('leaves a computer alone', async () => {
  finger = false;
  shape(1920, 1080, { width: 1920, height: 1080 });
  const { savePlayStyle, hasSizes, pixelRatio } = await start();
  savePlayStyle('tv');
  expect([content(), hasSizes(), pixelRatio()]).toEqual([USUAL, true, 3]);
});
