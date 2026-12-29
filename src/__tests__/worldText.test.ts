// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest';
import { CanvasTextMetrics, type Text } from 'pixi.js';
import type { ChatManager } from '../lib/chat/ChatManager';
import type { GameWorld } from '../lib/GameWorld';

let world: typeof import('../lib/render/worldText'), plates: typeof import('../lib/render/nameplate');
beforeEach(async () => {
  // No canvas here to measure text with.
  vi.spyOn(CanvasTextMetrics, 'measureText').mockImplementation((text) => ({ width: text.length * 6, height: 13 }) as CanvasTextMetrics);
  vi.resetModules();
  world = await import('../lib/render/worldText');
  plates = await import('../lib/render/nameplate');
});
const nameOf = () => plates.createNameplate('Rat', 100).container.children[0] as Text;
/** Height of the letters on the screen, in pixels of the page. */
const onScreen = (text: Text, zoom: number) => Number(text.style.fontSize) * text.scale.y * zoom;

it('unloads live text and asks for a frame on return', () => {
  const name = nameOf(), gone = world.createWorldText({ text: '10' });
  gone.destroy();
  const unload = vi.spyOn(name, 'unload'), old = vi.spyOn(gone, 'unload');
  const frame = vi.fn(), stop = world.bindWorldTextRestore(frame);
  const hidden = vi.spyOn(document, 'hidden', 'get');
  try {
    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(unload).not.toHaveBeenCalled();
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(unload).toHaveBeenCalledOnce();
    expect(old).not.toHaveBeenCalled();
    expect(frame).toHaveBeenCalledOnce();
    expect(unload.mock.invocationCallOrder[0]).toBeLessThan(frame.mock.invocationCallOrder[0]);
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    expect(frame).toHaveBeenCalledOnce();
    stop();
    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(frame).toHaveBeenCalledOnce();
  } finally {
    stop();
    hidden.mockRestore();
    name.destroy();
  }
});

it('gives names the size of the text of the bars, at any zoom, and follows the chosen size', () => {
  const name = nameOf();
  // 1920 by 1080, then 1280 by 720: the units of Medium, Small and Large (gamePanel.css).
  for (const [zoom, units] of [[4, [1.352, 1.217, 1.69]], [2.667, [0.901, 0.811, 1.127]]] as const) {
    world.setWorldTextZoom(zoom);
    for (const unit of units) {
      world.setWorldTextUnit(unit);
      expect(onScreen(name, zoom)).toBeCloseTo(18 * unit, 5);
    }
  }
});

it('orders names, speech and damage by size, all well below the size before, and keeps speech off the name', async () => {
  const { SpeechBubbleRenderer } = await import('../lib/chat/SpeechBubbleRenderer');
  const { CombatTextRenderer } = await import('../lib/jamera/combatText');
  world.setWorldTextZoom(4);
  world.setWorldTextUnit(1.352);
  const speech = new SpeechBubbleRenderer(), damage = new CombatTextRenderer();
  const bubble = { x: 0, y: 3, z: 7, senderName: 'Rat', text: 'Meep!', messageType: 'monsterSay' };
  const chat = { speechBubbles: [bubble], cleanupBubbles: () => {} };
  const now = 1000, hits = [{ x: 0, y: 3, z: 7, text: '10', color: 180, startedAt: now }];
  speech.update(chat as unknown as ChatManager, 7, () => true, now);
  damage.update({ animatedTexts: hits, playerZ: 7 } as unknown as GameWorld, now);
  const said = speech.getContainer().children[0] as Text;
  expect([nameOf(), said, damage.getContainer().children[0] as Text].map(text => Math.round(onScreen(text, 4)))).toEqual([24, 27, 32]); // They were 36, 44 and 48.
  // The name ends 16 above the tile, and its letters are 6 world pixels high here.
  expect(said.y).toBeLessThan(3 * 32 - 16 - 6);
});

it('wraps long replies to about 40 letters or the available width and keeps both top corners in view', async () => {
  const { SpeechBubbleRenderer } = await import('../lib/chat/SpeechBubbleRenderer');
  const speech = new SpeechBubbleRenderer();
  world.setWorldTextZoom(2);
  world.setWorldTextUnit(1);
  // Ten units per letter, four for the outline.
  vi.mocked(CanvasTextMetrics.measureText).mockImplementation((text, style) => {
    const width = Math.min(text.length * 10, style.wordWrapWidth);
    return { width: width + 4, height: 24 * Math.ceil(text.length * 10 / width) } as CanvasTextMetrics;
  });
  const bubble = { x: 10, y: 6, z: 7, senderName: 'Guide', text: 'Welcome '.repeat(15), messageType: 'say' };
  const chat = { speechBubbles: [bubble], cleanupBubbles: () => {} } as unknown as ChatManager;
  const view = { left: 320, right: 800, top: 192, bottom: 512 };
  for (const pixels of [960, 390, 960]) {
    view.right = view.left + pixels / 2;
    for (const x of [10, Math.floor((view.right - 1) / 32)]) {
      bubble.x = x;
      speech.update(chat, 7, () => true, 1000, view);
      const said = speech.getContainer().children[0] as Text;
      expect(said.visible).toBe(true);
      expect(said.text).toBe('Guide says:\n' + bubble.text);
      if (pixels === 390) expect(said.style.wordWrapWidth).toBeLessThan(390);
      else expect(said.style.wordWrapWidth).toBe(400);
      expect(said.x - said.width / 2).toBeGreaterThanOrEqual(view.left);
      expect(said.x + said.width / 2).toBeLessThanOrEqual(view.right);
      expect(said.y - said.height).toBeGreaterThanOrEqual(view.top);
    }
  }
});

it('starts below the bars of a phone, in two lines at most, and lets a newer text take the place of an older one', async () => {
  const { SpeechBubbleRenderer } = await import('../lib/chat/SpeechBubbleRenderer');
  const speech = new SpeechBubbleRenderer(), view = { left: 320, right: 515, top: 192, bottom: 512 };
  world.setWorldTextZoom(2);
  world.setWorldTextUnit(1);
  world.setWorldTextCovered(100);
  vi.mocked(CanvasTextMetrics.measureText).mockImplementation((text, style) => {
    const lines = text.split('\n').flatMap(line => line.match(new RegExp(`.{1,${Math.floor(style.wordWrapWidth / 10)}}`, 'g')) ?? ['']);
    return { width: Math.max(...lines.map(line => line.length * 10)), height: 24 * lines.length, lines } as CanvasTextMetrics;
  });
  const say = (senderName: string, x: number, text: string) => ({ senderName, x, y: 8, z: 7, text, messageType: 'say' });
  const me = say('Me', 12, 'hi\nbags'), sam = say('Sam', 13, 'Welcome '.repeat(30)), far = { ...say('Ann', 12, 'Hello'), y: 14 };
  const words = (...speechBubbles: unknown[]) => {
    speech.update({ speechBubbles, cleanupBubbles: () => {} } as unknown as ChatManager, 7, () => true, 1000, view);
    return (speech.getContainer().children as Text[]).filter(text => text.visible);
  };
  const [mine] = words(me);
  expect(mine.text).toBe('Me says:\nbags');
  const seen = words(me, far, sam);
  expect(seen.map(text => text.text.split('\n')[0])).toEqual(['Ann says:', 'Sam says:']);
  expect(seen[1].text.split('\n')).toHaveLength(3);
  expect(seen[1].text.endsWith('…')).toBe(true);
  for (const text of seen) expect(text.y - text.height).toBeGreaterThanOrEqual(view.top + 50);
  // On a big screen everything stays as it was.
  world.setWorldTextCovered(0);
  expect(words(me, far, sam).map(text => text.text)).toEqual(['Me says:\nhi\nbags', 'Ann says:\nHello', 'Sam says:\n' + sam.text]);
});

it('leaves out words from a tile that scrolled out of view, instead of holding them at the edge', async () => {
  const { SpeechBubbleRenderer } = await import('../lib/chat/SpeechBubbleRenderer');
  const speech = new SpeechBubbleRenderer();
  const speechBubbles = [9, 10].map(x => ({ x, y: 8, z: 7, senderName: 'Rat', text: 'Squeak!', messageType: 'monsterSay' }));
  speech.update({ speechBubbles, cleanupBubbles: () => {} } as unknown as ChatManager, 7, () => true, 1000,
    { left: 320, right: 800, top: 192, bottom: 512 });
  expect(speech.getContainer().children.map(word => word.visible)).toEqual([false, true]);
});

it('leaves the same space above an NPC name when speech lines stack', async () => {
  const { SpeechBubbleRenderer } = await import('../lib/chat/SpeechBubbleRenderer');
  const { ChatManager } = await import('../lib/chat/ChatManager');
  const speech = new SpeechBubbleRenderer(), chat = new ChatManager();
  const position = { x: 10, y: 3, z: 7 };
  for (const fromNpc of [false, true]) {
    const senderName = fromNpc ? 'Guide' : 'Me';
    chat.handleMessage({ senderName, fromNpc, position, messageType: 'say', text: 'Hi', timestamp: 1000 });
    chat.handleMessage({ senderName, fromNpc, position, messageType: 'say', text: 'Hello', timestamp: 1100 });
  }
  speech.update(chat, 7, () => true, 1100);
  const [player, npc] = speech.getContainer().children;
  expect(player.y).toBeCloseTo(3 * 32 - 16 - world.worldNameHeight());
  expect(npc.y).toBeCloseTo(player.y + 6);
  speech.destroy();
});

it('draws words on the tile where they were said, also seen from another floor (#945)', async () => {
  const { SpeechBubbleRenderer } = await import('../lib/chat/SpeechBubbleRenderer');
  const speech = new SpeechBubbleRenderer();
  const chat = { speechBubbles: [{ x: 10, y: 3, z: 7, senderName: 'Me', text: 'exura', messageType: 'say' }], cleanupBubbles: () => {} } as unknown as ChatManager;
  const seenFrom = (z: number) => { speech.update(chat, z, () => true, 1000); const [{ x, y }] = speech.getContainer().children; return [x, y]; };
  const [x, y] = seenFrom(7);
  expect(seenFrom(7)).toEqual([x, y]);
  // One floor up the ground below is drawn one tile further right and down (floorStack.ts).
  expect(seenFrom(6)).toEqual([x + 32, y + 32]);
  expect(seenFrom(8)).toEqual([x - 32, y - 32]);
});

it('hides words whose floor is not drawn, until it is drawn again', async () => {
  const { SpeechBubbleRenderer } = await import('../lib/chat/SpeechBubbleRenderer');
  const speech = new SpeechBubbleRenderer();
  const said = (z: number) => ({ x: 10, y: 3, z, senderName: 'Me', text: 'exura', messageType: 'say' });
  const chat = { speechBubbles: [said(7), said(8)], cleanupBubbles: () => {} } as unknown as ChatManager;
  const shown = (playerZ: number, ...drawn: number[]) => {
    speech.update(chat, playerZ, z => drawn.includes(z), 1000);
    return speech.getContainer().children.map(({ visible }) => visible);
  };
  expect(shown(7, 7, 8, 9)).toEqual([true, true]);
  expect(shown(8, 8, 9, 10)).toEqual([false, true]); // Down the stairs.
  expect(shown(7, 7, 8, 9)).toEqual([true, true]);
});

it('stays readable on a small phone, and else no larger than its creature allows', () => {
  const name = nameOf();
  world.setWorldTextUnit(0.72);
  world.setWorldTextZoom(412 / 352);
  expect(onScreen(name, 412 / 352)).toBeCloseTo(11, 5);
  world.setWorldTextZoom(915 / 480);
  expect(onScreen(name, 915 / 480)).toBeCloseTo(12.96, 5);
  world.setWorldTextUnit(5);
  expect(Number(name.style.fontSize) * name.scale.y).toBeCloseTo(9, 5);
});

it('draws text pixel for pixel, on a very fine display in blocks of whole pixels', () => {
  const name = nameOf(), speech = world.createWorldText({ text: 'exura', style: { fontSize: 20 } });
  // [pixels of the display per pixel of the page, its pixels per dot of a name]
  for (const [ratio, dot] of [[1, 1], [1.5, 2], [2, 2], [3, 4]]) {
    world.setWorldTextZoom(4, ratio);
    world.setWorldTextUnit(1.352);
    expect(speech.scale.x * 4 * ratio / speech.resolution).toBeCloseTo(1, 5);
    expect(name.scale.x * 4 * ratio / name.resolution).toBeCloseTo(dot, 5);
  }
  // Without smoothing between the dots, or they would blur.
  expect(name.textureStyle?.scaleMode).toBe('nearest');
});

it('ignores a size that is not ready and limits the texture', () => {
  const text = world.createWorldText({ text: '10' });
  world.setWorldTextZoom(4);
  world.setWorldTextUnit(1.5);
  for (const wrong of [0, Number.NaN, -1]) { world.setWorldTextZoom(wrong); world.setWorldTextUnit(wrong); }
  expect(text.resolution).toBe(1.5);
  world.setWorldTextZoom(4, 40);
  // Every pixel of the texture covers a whole number of the display's pixels.
  expect(text.resolution).toBeLessThanOrEqual(8);
  expect(60 / text.resolution % 1).toBeCloseTo(0, 5);
});
