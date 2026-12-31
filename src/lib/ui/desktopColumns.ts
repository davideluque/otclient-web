import './desktop.css';
import { watchFade } from './gamePanel';
import { shownPlan } from './desktopPlan';

/**
 * The two columns of the computer (#1338). They hold the same windows that float on a phone and a TV: for mouse and keyboard
 * those move in here, for a finger or a controller back onto the page. The order in the column is the order in this list.
 */
const PLACES: readonly (readonly [side: 'left' | 'right', group: string, windows: readonly string[]])[] = [
  ['right', 'top', ['.game-menu-btn', '.game-metrics.simple']],
  ['right', 'map', ['.minimap']],
  ['right', 'self', ['.hud', '.status-bar']],
  ['right', 'worn', ['.inventory-pane', '.combat-buttons']],
  ['right', 'around', ['.battle-list']],
  // First: whoever trades looks there, with the bags right below.
  ['left', 'deal', ['.shop-pane', '.trade-pane']],
  ['left', 'bags', ['.container-pane']],
  ['left', 'more', ['.skill-pane']],
];

export interface DesktopColumns { arrange(): void; destroy(): void }

export function createDesktopColumns(): DesktopColumns {
  const div = (className: string): HTMLElement => Object.assign(document.createElement('div'), { className });
  const sides = { left: div('side side-left'), right: div('side side-right') };
  const lists = { left: div('side-scroll gp-list'), right: div('side-scroll gp-list') };
  const stopFades = [lists.left, lists.right].map(list => watchFade(list));
  sides.left.append(lists.left);
  sides.right.append(lists.right);
  const homes = new Map<string, HTMLElement>();
  for (const [where, group, windows] of PLACES) {
    const home = lists[where].appendChild(div('side-part side-' + group));
    for (const name of windows) homes.set(name, home);
  }
  /** Where each of them was: the menu button has a parent of its own. */
  const from = new Map<HTMLElement, HTMLElement>();
  const arriving = (nodes: Iterable<Node>): void => {
    for (const node of nodes) {
      if (!(node instanceof HTMLElement) || node.parentElement !== document.body) continue;
      for (const [name, home] of homes) {
        const found = node.matches(name) ? node : node.querySelector<HTMLElement>(':scope > ' + name);
        if (!found) continue;
        from.set(found, found.parentElement!);
        // The equipment can open after the fighting buttons have already taken their place.
        if (name === '.inventory-pane') home.prepend(found); else home.append(found);
      }
    }
  };
  // A window that is opened for the first time is put on the page: it goes to its place before it is drawn.
  const watch = new MutationObserver(changes => { for (const { addedNodes } of changes) arriving(addedNodes); });
  let framed = false;
  function arrange(): void {
    const plan = shownPlan();
    if (plan) {
      // In a narrow window there is one column: what you carry stands below the rest.
      const only = !plan.left;
      sides.left.classList.toggle('side-inside', only);
      const parent = only ? lists.right : document.body;
      if (sides.left.parentElement !== parent) parent.append(sides.left);
    }
    if (framed === !!plan) return;
    framed = !!plan;
    if (framed) {
      document.body.append(sides.right);
      arriving([...document.body.children]);
      watch.observe(document.body, { childList: true });
    } else release();
  }
  function release(): void {
    watch.disconnect();
    // Somebody may have closed the game with a window in its place: only what is still there goes back.
    for (const [window, parent] of from) if (window.closest('.side')) parent.append(window);
    from.clear();
    sides.left.remove();
    sides.right.remove();
  }
  return { arrange, destroy() {
    if (framed) release();
    framed = false;
    for (const stop of stopFades) stop();
  } };
}
