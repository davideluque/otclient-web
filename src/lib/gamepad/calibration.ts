import type { Button } from './mapping';
import { captureSource, hasNavigation, controls, rawButtons, type Profile, type Source, type Control, type RawPad } from './device';
import { buttonName } from './buttonNames';
import { dialog } from './focus';
import { showNamedText } from '../ui/gamePanel';

const axes: Record<Exclude<Control, Button>, string> = {
  'leftX+':'left stick right', 'leftX-':'left stick left', 'leftY+':'left stick down', 'leftY-':'left stick up',
  'rightX+':'right stick right', 'rightX-':'right stick left', 'rightY+':'right stick down', 'rightY-':'right stick up',
};
function label(control: Control): string {
  if (control in axes) return axes[control as keyof typeof axes];
  if (control === 'touchpad') return buttonName('touchpad') + ' click';
  return ['up','right','down','left'].includes(control) ? buttonName(control as Button) : '{' + control + '}';
}
const write = (el: HTMLElement, text: string) => showNamedText(el, text, buttonName);
const first: Control[] = ['cross','circle','up','down','left','right','options'];
const leftStick: Control[] = ['leftX+','leftX-','leftY+','leftY-'];

/** Holding any button this long cancels, also on a controller whose buttons nobody knows. */
const CANCEL_HOLD_MS = 3000;
/** Without a press for this long, nobody is there. */
const ALONE_MS = 15_000;

/** Learns the buttons of a controller. The profile in use stays until `complete`. */
export function calibrate(complete: (p: Profile) => void, cancel: () => void) {
  const panel = dialog('Calibrate controller', null); // The pad only answers the questions here.
  const help = panel.el.appendChild(document.createElement('p'));
  const live = panel.el.appendChild(document.createElement('output'));
  const offer = panel.el.appendChild(document.createElement('p'));
  const wayOut = panel.el.appendChild(document.createElement('p'));
  const profile = Object.fromEntries(controls.map(key => [key,null])) as Profile;
  const order = [...first,...controls.filter(key => !first.includes(key))];
  let index = 0;
  /** The last press or click, from the first frame on. */
  let since: number | null = null;
  let now: number | null = null;
  let started = false, ended = false;
  /** Since when each button is down. Null before the first look, also after the page was away. */
  let held: Map<number, number> | null = null;
  /** A press that began here, not the one that opened this. */
  let ownPress = false;
  let stableSince = 0;
  let lastAxes: number[] = [];
  let lastButtons = '';
  let neutral: number[] | null = null;
  let candidate: Source | null = null;
  const actions = panel.el.appendChild(document.createElement('div'));
  actions.className = 'pad-actions';
  const start = panel.button('Start', begin, actions);
  const skip = panel.button('Skip', () => advance(null), actions);
  const finish = panel.button('Finish', () => { if (hasNavigation(profile)) complete(profile); }, actions);
  panel.button('Cancel', stop, actions).dataset.padBack = '';
  skip.hidden = finish.hidden = live.hidden = true;
  help.textContent = 'The game asks for each button and stick, one after the other. Press any button to start.';
  start.focus();

  function stop() { ended = true; cancel(); }
  function begin() {
    started = true;
    start.hidden = true;
    skip.hidden = finish.hidden = live.hidden = false;
    skip.focus();
    prompt();
  }
  /** Says how to get out, and gets out. True when it ended. */
  function leaving(at: number, down: readonly number[]): boolean {
    since ??= at;
    const before = held;
    held = new Map(down.map(button => [button, before?.get(button) ?? at]));
    const pressedNow = before !== null && down.some(button => !before.has(button));
    if (pressedNow) ownPress = true;
    if (down.length || before?.size) since = at;
    const longest = Math.max(0, ...[...held.values()].map(from => at - from)), alone = at - since;
    if (longest >= CANCEL_HOLD_MS || alone >= ALONE_MS) { stop(); return true; }
    const text = longest > 700 ? 'Keep holding to cancel: ' + Math.ceil((CANCEL_HOLD_MS - longest) / 1000) + ' s'
      : 'To cancel, hold any button for 3 seconds. Ends by itself in ' + Math.ceil((ALONE_MS - alone) / 1000) + ' s.';
    if (wayOut.textContent !== text) wayOut.textContent = text;
    return false;
  }

  function prompt() {
    since = now;
    offer.textContent = '';
    finish.disabled = !hasNavigation(profile);
    if (!finish.disabled) write(offer, 'Press the assigned {cross} again to finish now.');
    write(help, (index+1) + ' of ' + order.length + ' · ' + (neutral
      ? 'Press or fully move ' + label(order[index]) + ', then release.'
      : 'Release every control and leave both sticks centered.'));
  }
  function advance(source: Source | null) {
    profile[order[index++]] = source;
    candidate = null;
    if (index === first.length && !hasNavigation(profile)) {
      // Offer alternative navigation immediately when D-pad directions were skipped.
      order.splice(index,order.length-index,...leftStick,...order.slice(index).filter(key => !leftStick.includes(key)));
    }
    if (index === order.length) {
      if (hasNavigation(profile)) { complete(profile); return; }
      index = 0;
      prompt();
      write(offer, 'For navigation, assign {cross}, {circle}, {options} and four D-pad or left-stick directions. Cancel to use the remote.');
    } else prompt();
  }
  return { el: panel.el, close: panel.close,
    /** Nobody looks at the controller for a while, such as in another window: that time is no hold and no absence. */
    pause() { held = null; since = null; },
    sample(pad: RawPad, timestamp: number) {
    if (ended) return;
    now = timestamp;
    const pressed = pad.buttons.flatMap((b,i) => b.pressed || b.value > .6 ? [i] : []).join(',');
    const down = rawButtons(pad);
    if (leaving(now, down)) return;
    if (lastAxes.length !== pad.axes.length || pressed !== lastButtons
      || pad.axes.some((v,i) => Math.abs(v-lastAxes[i]) > .04)) {
      stableSince = now;
      lastAxes = Array.from(pad.axes);
      lastButtons = pressed;
    }
    if (!started) {
      if (!down.length && ownPress) begin();
      return;
    }
    const source = neutral ? captureSource(pad,neutral) : null;
    const raw = source && ('button' in source ? 'Button ' + source.button : 'Axis ' + source.axis + ' = ' + source.active.toFixed(2));
    if (live.textContent !== (raw || 'At rest')) live.textContent = raw || 'At rest';
    if (!neutral) {
      if (!pressed && now-stableSince >= 350) { neutral = Array.from(pad.axes); prompt(); }
      return;
    }
    if (!candidate) { if (source) since = now; candidate = source; return; }
    if (source && 'button' in source && 'axis' in candidate) candidate = source;
    if ('axis' in candidate) {
      const delta = pad.axes[candidate.axis] - candidate.neutral;
      const peak = candidate.active - candidate.neutral;
      // Some unsigned-at-boot triggers first report a negative value on light pressure.
      if (['r2','l2'].includes(order[index]) && candidate.neutral === 0 && peak < 0 && delta > .65) {
        candidate.active = pad.axes[candidate.axis];
        return;
      }
      if (delta / peak >= 1) candidate.active = pad.axes[candidate.axis];
      if (delta / peak > .65) return; // Wait for retreat from the peak before learning the resting value.
    }
    if (pressed || now-stableSince < 160) return;
    neutral = Array.from(pad.axes);
    const learned = candidate;
    candidate = null;
    if ('axis' in learned) learned.neutral = neutral[learned.axis];
    const duplicate = order.find(key => {
      if (key === order[index]) return false;
      const other = profile[key];
      if (!other) return false;
      if ('button' in learned) return 'button' in other && other.button === learned.button;
      return 'axis' in other && other.axis === learned.axis && Math.abs(other.active-learned.active) < .12;
    });
    if (duplicate === 'cross' && hasNavigation(profile)) { complete(profile); return; }
    if (duplicate) write(offer, 'Already assigned. Try ' + label(order[index]) + ' again.');
    else advance(learned);
  } };
}
