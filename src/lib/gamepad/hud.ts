import { spellByWords, spellIconUrl } from '../spells';
import { emptySetHint, spellSetsTip } from '../controllerHints';
import { namedAction } from './actions';
import { activeFamily, buttonName, layerNames, slotCombo, slotNames } from './buttonNames';
import { LAYER_COUNT } from './bindings';

const SLOTS = 6;
/** Pictures in a set's badge; the rest are counted, so the badge stays small. */
const PREVIEW_ICONS = 3;

function ensureStyles() {
  if (document.getElementById('controller-hud-style')) return;
  const style = document.createElement('style');
  style.id = 'controller-hud-style';
  // Chromium 79 (webOS): no flexbox gap, no inset, no :is().
  style.textContent = `
  .controller-hud { position:fixed; z-index:32; right:calc(10px + var(--game-inset-right,0px)); bottom:calc(10px + var(--game-inset-bottom,0px));
    pointer-events:none; color:#f3edd8; background:rgba(24,26,30,.92); border:1px solid #807b70; border-radius:7px;
    padding:.4em .65em; font:.9rem/1.35 system-ui,sans-serif; }
  .controller-hud [hidden] { display:none !important }
  .pad-active:not(.tv-layout) .controller-hud { bottom:calc(170px + var(--game-inset-bottom,0px)) }
  .controller-hud-head { display:flex; align-items:center; flex-wrap:wrap }
  .controller-hud-head > strong { margin-right:.6em }
  .controller-hud ul { display:grid; grid-template-columns:repeat(3,auto); gap:2px 12px; list-style:none; margin:0; padding:0 }
  .controller-hud img { width:1.4em; height:1.4em; vertical-align:middle; margin:0 .2em; image-rendering:pixelated }
  .controller-world-action { white-space:pre-line }
  .controller-hud li { max-width:15em; white-space:nowrap; overflow:hidden; text-overflow:ellipsis }
  .controller-hud li small { font-size:.72em; color:#9fcbff; font-weight:700 }
  .controller-hud li[data-cooling="true"] { opacity:.55; text-decoration:line-through }
  .controller-hud-sets { display:flex; flex-wrap:wrap }
  .controller-hud-set { display:inline-flex; align-items:center; margin:0 .35em .15em 0; padding:0 .4em; border-radius:999px;
    border:1px solid #5d6069; color:#c9c4b4; font-size:.8em; opacity:.85 }
  .controller-hud-set b { font-weight:700; margin-right:.3em }
  .controller-hud-set img { width:1.15em; height:1.15em; margin:0 .05em; opacity:.7 }
  .controller-hud-set i { font-style:normal; opacity:.75 }
  .controller-hud-set[data-empty="true"] { border-style:dashed; opacity:.6 }
  .controller-hud[data-layer="0"] .controller-hud-set { opacity:.9 }
  .controller-hud:not([data-layer="0"]) .controller-hud-set { opacity:.4 }
  .controller-hud .controller-hud-set[data-held="true"] { opacity:1; color:#0d1b2a; background:#6cb2ff; border-color:#6cb2ff; border-style:solid }
  .controller-hud-set[data-held="true"] img, .controller-hud-set[data-held="true"] i { opacity:1 }
  .controller-hud:not([data-layer="0"]) { border-color:#6cb2ff }
  .controller-hud-empty { margin:.2em 0; color:#c9c4b4 }
  .controller-hud-tip { margin-top:.35em; padding:.3em .5em; border-left:3px solid #6cb2ff; background:rgba(108,178,255,.12); max-width:28em }
  `;
  document.head.appendChild(style);
}

/** What one spell set holds, for its badge: a light preview of the assigned spells. */
export interface SetSummary { filled: number; icons: {src: string; alt: string}[]; labels: string[] }
export function summarizeSet(bindings: readonly string[], layer: number): SetSummary {
  const icons: {src: string; alt: string}[] = [];
  const labels: string[] = [];
  for (let i = 0; i < SLOTS; i++) {
    const words = bindings[layer * SLOTS + i] || '';
    if (!words) continue;
    const command = namedAction(words);
    const spell = command ? undefined : spellByWords(words);
    const icon = spell && spellIconUrl(spell);
    if (icon) icons.push({src: icon, alt: spell.name});
    labels.push(command?.label ?? spell?.name ?? words);
  }
  return {filled: labels.length, icons, labels};
}

export function createControllerHUD(parent: HTMLElement = document.body) {
  ensureStyles();
  const el = document.createElement('aside');
  el.className = 'controller-hud';
  el.dataset.layer = '0';
  const head = document.createElement('div');
  head.className = 'controller-hud-head';
  // The set in use; tests read it as the first <strong>.
  const layerName = document.createElement('strong');
  const sets = document.createElement('div');
  sets.className = 'controller-hud-sets';
  head.append(layerName, sets);
  const list = document.createElement('ul');
  const empty = document.createElement('p');
  empty.className = 'controller-hud-empty';
  empty.hidden = true;
  const tip = document.createElement('p');
  tip.className = 'controller-hud-tip';
  tip.setAttribute('role', 'status');
  tip.hidden = true;
  const prompt = document.createElement('div');
  prompt.className = 'controller-world-action';
  prompt.hidden = true;
  el.append(head, list, empty, tip, prompt);
  const family = () => activeFamily();
  let names = {family: family(), layers: layerNames(), slots: slotNames()};
  const items = names.slots.map(() => list.appendChild(document.createElement('li')));
  // One badge per extra set: L1, L2 and L1 + L2.
  const badges = Array.from({length: LAYER_COUNT - 1}, (_, i) => {
    const badge = sets.appendChild(document.createElement('span'));
    badge.className = 'controller-hud-set';
    badge.dataset.set = String(i + 1);
    return badge;
  });
  parent.appendChild(el);
  let drawnLayer = -1;
  let drawnSets = '';
  let tipShown = false;

  function drawBadges(bindings: readonly string[]) {
    badges.forEach((badge, i) => {
      const layer = i + 1;
      const summary = summarizeSet(bindings, layer);
      const name = names.layers[layer];
      const title = document.createElement('b');
      title.textContent = name;
      badge.replaceChildren(title);
      const shown = summary.icons.slice(0, PREVIEW_ICONS);
      for (const icon of shown) {
        const image = document.createElement('img');
        image.src = icon.src;
        image.alt = '';
        badge.appendChild(image);
      }
      const extra = summary.filled - shown.length;
      if (!summary.filled) badge.appendChild(document.createElement('i')).textContent = 'empty';
      else if (extra > 0) badge.appendChild(document.createElement('i')).textContent = '+' + extra;
      badge.dataset.empty = String(!summary.filled);
      badge.dataset.filled = String(summary.filled);
      const text = name + ': ' + (summary.filled ? summary.labels.join(', ') : 'empty');
      badge.title = text;
      badge.setAttribute('aria-label', text);
    });
  }

  function showTip(show: boolean) {
    if (show === tipShown && (!show || tip.dataset.family === names.family)) return;
    tipShown = show;
    tip.hidden = !show;
    tip.dataset.family = names.family;
    tip.textContent = show ? spellSetsTip(buttonName) : '';
  }

  return { el, prompt(label: string) {
    if (prompt.textContent === label) return;
    prompt.textContent = label;
    prompt.hidden = !label;
  },
  /** The one-time spell sets tip (#695); false hides it. */
  tip: showTip,
  update(layer: number, bindings: readonly string[], cooldown: (s: string) => number, now: number) {
    // A different pad family redraws every slot with its own button names.
    const current = family();
    const renamed = current !== names.family;
    if (renamed) names = {family: current, layers: layerNames(), slots: slotNames()};
    const relayered = layer !== drawnLayer;
    if (relayered) {
      drawnLayer = layer;
      el.dataset.layer = String(layer);
      badges.forEach((badge, i) => { badge.dataset.held = String(i + 1 === layer); });
    }
    if (layerName.textContent !== names.layers[layer]) layerName.textContent = names.layers[layer];
    // The editor changes bindings in place: compare their content, not the array.
    const setKey = names.family + '|' + bindings.join('|');
    if (setKey !== drawnSets) { drawnSets = setKey; drawBadges(bindings); }
    let filled = 0;
    items.forEach((item, i) => {
      const words = bindings[layer * SLOTS + i] || '';
      if (words) filled++;
      if (item.dataset.words !== words || renamed || relayered) {
        const command = namedAction(words);
        const spell = spellByWords(words);
        const icon = spell && spellIconUrl(spell);
        // Holding a set, each slot names the whole combination, e.g. "L1 + ✕".
        if (layer) {
          // The held part in small type keeps the HUD narrow; the text still reads "L1 + ✕".
          const held = slotCombo(layer, i);
          const button = names.slots[i];
          item.replaceChildren(document.createElement('small'), button + ' ');
          (item.firstChild as HTMLElement).textContent = held.slice(0, held.length - button.length);
        } else item.replaceChildren(names.slots[i] + ' ');
        if (icon) {
          const image = document.createElement('img');
          image.src = icon;
          image.alt = spell.name;
          item.appendChild(image);
        }
        item.append(command?.label || words || '—');
        item.title = command ? command.label : spell ? spell.name + ' · ' + words : 'Empty slot';
        item.dataset.words = words;
      }
      const cooling = String(!!words && !namedAction(words) && cooldown(words) > now);
      if (item.dataset.cooling !== cooling) item.dataset.cooling = cooling;
    });
    // A set with nothing in it says where to fill it, instead of six dashes.
    const blank = filled === 0;
    if (list.hidden !== blank) list.hidden = blank;
    if (empty.hidden !== !blank) empty.hidden = !blank;
    if (blank && (renamed || empty.textContent === '')) empty.textContent = emptySetHint(buttonName);
    if (tipShown && tip.dataset.family !== names.family) showTip(true);
  }, destroy: () => el.remove() };
}
