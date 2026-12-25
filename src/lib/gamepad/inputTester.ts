import { dialog } from './focus';
import { buttonName, onFamilyChange } from './buttonNames';
import { drawRing } from './holdRing';
import { buttons, type Button, type Snapshot } from './mapping';
import { HOLD_CHOICES, RING_MS } from '../holdTime';
import { keyBadge } from '../ui/gamePanel';

/** What a press of this length does in the game. */
export function pressKind(ms: number, holdMs: number): 'Tap' | 'Let go too early' | 'Hold' {
  return ms <= RING_MS ? 'Tap' : ms < holdMs ? 'Let go too early' : 'Hold';
}
const seconds = (ms: number): string => ms / 1000 + ' s';

/** Every control as it is now: buttons light up while they are down, a ring shows a hold, sticks show their position. */
export function openInputTester(returnTo: HTMLElement | undefined, hold: { get(): number; set(ms: number): void }) {
  const panel = dialog('Test buttons', [[['options','circle'],'together: Close']]);
  panel.el.classList.add('pad-tester');
  const keys = panel.el.appendChild(document.createElement('div'));
  keys.className = 'pad-tester-keys';
  const last = panel.el.appendChild(document.createElement('p')), duration = panel.el.appendChild(document.createElement('p'));
  last.className = 'pad-tester-last';
  last.textContent = 'Press or hold any button.';
  const out = panel.el.appendChild(document.createElement('output'));
  /** `ms`: how long it was seen down. The game counts the same way, not up to the look that finds it released. */
  const down = new Map<Button, { since: number; ms: number; ring: SVGElement | null }>();
  function drawNames() {
    down.clear();
    keys.replaceChildren(...buttons.map(button => {
      const key = keyBadge(buttonName(button));
      key.dataset.button = button;
      key.setAttribute('role','img');
      return key;
    }));
  }
  const drawDuration = () => { duration.textContent = 'Hold duration: ‹ ' + seconds(hold.get()) + ' ›  Left and right change it.'; };
  drawNames();
  drawDuration();
  panel.onClose(onFamilyChange(drawNames));
  function close() {
    panel.close();
    if (returnTo?.isConnected) returnTo.focus();
  }
  const button = panel.touchButton('Close',close);
  button.dataset.padBack = '';
  panel.focusSelf();
  button.focus();
  function stepDuration(by: number) {
    const next = HOLD_CHOICES[HOLD_CHOICES.findIndex(ms => ms === hold.get()) + by];
    if (next) hold.set(next);
    drawDuration();
  }
  function press(name: Button, key: HTMLElement, now: number) {
    const held = down.get(name);
    if (!held) {
      down.set(name, { since: now, ms: 0, ring: null });
      if (name === 'left' || name === 'right') stepDuration(name === 'left' ? -1 : 1);
      return;
    }
    const ms = held.ms = now - held.since;
    if (ms > RING_MS && !held.ring) held.ring = drawRing(key, Math.max(1, hold.get() - RING_MS), ms - RING_MS);
    if (ms >= hold.get()) tell(name, ms);
  }
  function release(name: Button) {
    const held = down.get(name);
    if (!held) return;
    held.ring?.remove();
    down.delete(name);
    tell(name, held.ms);
  }
  function tell(name: Button, ms: number) {
    const text = buttonName(name) + ' · ' + pressKind(ms, hold.get()) + ' · ' + (ms / 1000).toFixed(1) + ' s';
    if (last.textContent !== text) last.textContent = text;
  }
  return { ...panel, close, update(snapshot: Snapshot | null, now: number) {
    for (const key of keys.children) {
      const name = (key as HTMLElement).dataset.button as Button, pressed = !!snapshot?.pressed.has(name);
      key.classList.toggle('down', pressed);
      key.setAttribute('aria-label', buttonName(name) + (pressed ? ' pressed' : ' released'));
      if (pressed) press(name, key as HTMLElement, now); else release(name);
    }
    const at = (stick: Snapshot['left']) => stick.map(n => n.toFixed(2)).join(', ');
    const text = snapshot ? 'Left stick: ' + at(snapshot.left) + ' · Right stick: ' + at(snapshot.right)
      : 'The controller is not ready. Press a button, or calibrate it.';
    if (text !== out.textContent) out.textContent = text;
  }};
}
