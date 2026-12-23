/**
 * Create's full layout (#695): a picture of the pad with every button where
 * it sits, the four spell sets on each spell button, and the sticks. Labels
 * come from the live bindings and button names; nothing here is editable
 * (Controller spells is the editor).
 */
import { bindingLabel, namedAction } from './actions';
import { arrows, buttonName, combo, hasTouchpad, layerNames, onFamilyChange, slotButtons, slotCombo } from './buttonNames';
import { gestureLabel, turnBindings, type Gesture, type GestureBindings } from './gestures';
import { LAYER_COUNT } from './bindings';
import { dialog } from './focus';

function ensureStyles() {
  if (document.getElementById('pad-layout-style')) return;
  const style = document.createElement('style');
  style.id = 'pad-layout-style';
  // Chromium 79 (webOS): grid gap is fine, flexbox gap and inset are not.
  style.textContent = `
  [data-pad-dialog].pad-layout { padding:.8rem 1rem }
  .tv-layout [data-pad-dialog].pad-layout { top:46%; max-height:84vh }
  .pad-layout h2 { margin:0 0 .3rem }
  .pad-map { font-size:.74em; line-height:1.28; margin:0 auto; max-width:72em }
  .pad-map-legend { display:flex; flex-wrap:wrap; align-items:center; margin:0 0 .4em }
  .pad-map-legend > span { margin:0 1em .2em 0; white-space:nowrap }
  .pad-map-tag { display:inline-block; min-width:1.2em; padding:0 .35em; margin-right:.3em; border-radius:4px; font-weight:700;
    font-size:.85em; text-align:center; color:#101317 }
  .pad-map-tag[data-set="0"] { background:#d8d2c0 } .pad-map-tag[data-set="1"] { background:#6cb2ff }
  .pad-map-tag[data-set="2"] { background:#e5a85a } .pad-map-tag[data-set="3"] { background:#b48ef0 }
  .pad-map-body { display:grid; grid-template-columns:.9fr .9fr 1.2fr 1fr 1fr; gap:.4em .55em; padding:.7em 1em 1em;
    background:radial-gradient(ellipse at 50% 30%, #3a3f48, #24272d 75%); border:2px solid #5a5e67; border-radius:2em 2em 4em 4em;
    grid-template-areas:
      "l2 l1 centre r1 r2"
      "dpad dpad centre triangle triangle"
      "lstick lstick rstick square circle"
      "lstick lstick rdir cross cross"; }
  .pad-map-card { background:rgba(16,18,22,.86); border:1px solid #636771; border-radius:.6em; padding:.25em .5em; min-width:0 }
  .pad-map-card h3 { margin:0 0 .1em; font-size:1em; color:#ffe9a8 }
  .pad-map-card ol { list-style:none; margin:0; padding:0; min-width:0 }
  .pad-map-card li, .pad-map-card p { margin:0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis }
  .pad-map-card li[data-empty="true"] { color:#8d8a80 }
  .pad-map-slot { display:grid; grid-template-columns:auto 1fr; grid-column-gap:.45em; align-items:start }
  .pad-map-slot h3 { min-width:1.6em; text-align:center; border-radius:999px; background:#4a4f59; padding:0 .3em }
  .pad-map-directions { display:grid; grid-template-columns:1fr 1fr; grid-column-gap:.6em }
  `;
  document.head.appendChild(style);
}

/** One spell button: what each of the four sets casts with it. */
function slotLines(words: readonly string[], repeat: readonly boolean[] | undefined, slot: number) {
  const list = document.createElement('ol');
  for (let layer = 0; layer < LAYER_COUNT; layer++) {
    const index = layer * slotButtons.length + slot;
    const label = bindingLabel(words[index] || '');
    const repeats = repeat?.[index] && !namedAction(words[index]);
    const line = list.appendChild(document.createElement('li'));
    const tag = line.appendChild(document.createElement('span'));
    tag.className = 'pad-map-tag';
    tag.dataset.set = String(layer);
    tag.textContent = layer ? layerNames()[layer] : '·';
    line.append(label ? label + (repeats ? ' ↻' : '') : '—');
    line.dataset.empty = String(!label);
    line.title = slotCombo(layer, slot) + ': ' + (label || 'Empty');
    line.setAttribute('aria-label', line.title);
  }
  return list;
}

const gestureBinding = (binding: string) => turnBindings.find(turn => turn.id === binding)?.label ?? bindingLabel(binding);
/** A gesture in one line: "Face north", or "Target next monster, hold Stop attacking". */
function describe(gestures: GestureBindings, name: Gesture): string {
  const {press, hold} = gestures[name];
  return [press && gestureBinding(press), hold && 'hold ' + gestureBinding(hold)].filter(Boolean).join(', ');
}
/** A stick press on two lines: what a press does and what a hold does. */
function pressHold(gestures: GestureBindings, name: Gesture): string[] {
  const {press, hold} = gestures[name];
  return ['Press · ' + (press ? gestureBinding(press) : '—'), 'Hold · ' + (hold ? gestureBinding(hold) : '—')];
}

export function openPadLayout(words: readonly string[], repeatSlots?: readonly boolean[], gestures?: GestureBindings) {
  ensureStyles();
  const panel = dialog('Controller layout');
  panel.el.classList.add('pad-layout');
  const map = document.createElement('div');
  map.className = 'pad-map';
  panel.el.appendChild(map);

  function card(area: string, title: string, body: (string | HTMLElement)[], className = '') {
    const el = document.createElement('div');
    el.className = 'pad-map-card ' + className;
    el.style.gridArea = area;
    el.dataset.area = area;
    el.appendChild(document.createElement('h3')).textContent = title;
    for (const part of body) {
      if (typeof part === 'string') el.appendChild(document.createElement('p')).textContent = part;
      else el.appendChild(part);
    }
    return el;
  }

  function draw() {
    const sets = layerNames();
    const legend = document.createElement('div');
    legend.className = 'pad-map-legend';
    sets.forEach((name, layer) => {
      const item = legend.appendChild(document.createElement('span'));
      const tag = item.appendChild(document.createElement('span'));
      tag.className = 'pad-map-tag';
      tag.dataset.set = String(layer);
      tag.textContent = layer ? name : '·';
      item.append(layer ? 'Hold ' + name : 'Nothing held');
    });
    const body = document.createElement('div');
    body.className = 'pad-map-body';
    // The spell buttons: four face buttons in a diamond, R1 and R2 on the right shoulder.
    slotButtons.forEach((button, slot) => {
      body.appendChild(card(button, buttonName(button), [slotLines(words, repeatSlots, slot)],
        'pad-map-slot'));
    });
    body.appendChild(card('l1', buttonName('l1'), ['Hold · ' + sets[1] + ' set', combo('l1', 'l2') + ' · both']));
    body.appendChild(card('l2', buttonName('l2'), ['Hold · ' + sets[2] + ' set']));
    body.appendChild(card('dpad', 'D-pad · Left stick', ['Walk']));
    if (gestures) {
      // Stick presses: the press and hold choices, then the same press with L1 held.
      const withL1 = (name: Gesture) => {
        const text = describe(gestures, name);
        return text ? [gestureLabel(name) + ' · ' + text] : [];
      };
      body.appendChild(card('lstick', gestureLabel('l3'), [...pressHold(gestures, 'l3'), ...withL1('l1L3')]));
      body.appendChild(card('rstick', gestureLabel('r3'), [...pressHold(gestures, 'r3'), ...withL1('l1R3')]));
      // The four pushes of the right stick, two to a line.
      const directions = document.createElement('div');
      directions.className = 'pad-map-directions';
      for (const [name, arrow] of [['stickNorth', arrows.up], ['stickEast', arrows.right], ['stickSouth', arrows.down], ['stickWest', arrows.left]] as const) {
        const line = directions.appendChild(document.createElement('p'));
        line.textContent = arrow + ' ' + (describe(gestures, name) || '—');
        line.title = gestureLabel(name) + ': ' + (describe(gestures, name) || 'Empty');
      }
      body.appendChild(card('rdir', 'Right stick', [directions]));
    }
    const centre = [buttonName('create') + ' · This layout', combo('l1', 'create') + ' · Phrases', buttonName('options') + ' · Menu'];
    if (gestures && hasTouchpad()) centre.push(gestureLabel('touchpad') + ' · ' + (describe(gestures, 'touchpad') || '—'));
    body.appendChild(card('centre', 'Menus', centre));
    map.replaceChildren(legend, body);
  }
  draw();
  const close = panel.button('Close', () => panel.close());
  close.dataset.padBack = '';
  close.focus();
  // Another pad family redraws the picture with its names at once.
  const stop = onFamilyChange(() => {
    if (!panel.el.isConnected) { stop(); return; }
    draw();
  });
  panel.onClose(stop);
  return panel;
}
