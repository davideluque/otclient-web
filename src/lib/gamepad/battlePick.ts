import './battlePick.css';
import { showActionSheet, type ActionSheetAction, type ActionSheetHandle } from '../actionSheet';
import { holdText, type AttackNeeds } from '../combat/playerAttack';
import type { GameWorld } from '../GameWorld';
import { LOSING_HOLD_MS } from '../holdTime';
import type { BattleBindingHandle } from '../jamera/battleBinding';
import type { CombatBindingHandle } from '../jamera/combatBinding';
import { Direction } from '../player';
import { keepInView, onPadChange, padUsed, showHints, type Hint, type PadInputDetail } from '../ui/gamePanel';
import { buttonName } from './buttonNames';
import type { PickButton } from './mapping';

/** After the mark had to move by itself a press does nothing for this long: it was meant for the name before. */
const SETTLE_MS = 400;
const SAY_MS = 2500;

export interface BattlePickHost {
  battle: Pick<BattleBindingHandle, 'list' | 'visible' | 'setVisible' | 'holdOrder' | 'refresh'>;
  world: Pick<GameWorld, 'creatureKind' | 'getCreature' | 'onChange'>;
  combat: Pick<CombatBindingHandle, 'targetId' | 'attackNeeds' | 'fight'>;
  /** Everything else that can be done with a creature. */
  menu(id: number): { title: string; actions: ActionSheetAction[] } | null;
  /** The menu of the tile, which the same hold opens when nobody is around. */
  tile(): void;
  closed(): void;
}

export interface BattlePick {
  /** Who is marked, or 0. */
  readonly markedId: number;
  /** Its own menu is open in front of the list. */
  readonly inMenu: boolean;
  /** Once per frame; `cross`: still down since the press that this list got. */
  update(now: number, cross: boolean): void;
  move(direction: Direction, now: number, repeat?: boolean): void;
  press(button: PickButton, now: number): void;
  close(): void;
}

/**
 * The controller's mark in the Battle list (#946): the D-pad chooses a name, cross attacks. The list is the one
 * the player knows; when it was hidden it goes away again. Null when nobody is in it: then nothing has changed.
 */
export function openBattlePick(host: BattlePickHost): BattlePick | null {
  const { battle, world, combat } = host, { el } = battle.list;
  const wasHidden = !battle.visible;
  if (wasHidden) battle.setVisible(true); else battle.refresh();
  const rows = (): HTMLElement[] => [...el.querySelectorAll<HTMLElement>('.entry:not(.gone)')];
  const idOf = (row: HTMLElement): number => Number(row.dataset.id);
  let shown = rows().map(idOf);
  if (!shown.length) {
    if (wasHidden) battle.setVisible(false);
    return null;
  }
  battle.holdOrder(true);

  const isMonster = (id: number): boolean => world.creatureKind(id) === 'monster';
  /** 0: nobody. The mark never goes to a player or an NPC by itself, only to the target. */
  let marked = shown.includes(combat.targetId) ? combat.targetId : shown.find(isMonster) ?? 0;
  /** An id can go to another player: the mark means this one. */
  let markedName: string | undefined;
  let settled = -Infinity, holding: { since: number; fill: HTMLElement } | null = null;
  let saidUntil = 0, drawn = '', closed = false;
  let sheet: ActionSheetHandle | null = null;

  const foot = document.createElement('div');
  foot.className = 'battle-pick';
  const said = foot.appendChild(document.createElement('p'));
  said.className = 'battle-say';
  said.setAttribute('role', 'status');
  const hints = foot.appendChild(document.createElement('p'));
  hints.className = 'gp-hints';
  el.appendChild(foot);

  const say = (text: string, now: number): void => { said.textContent = text; saidUntil = now + SAY_MS; };
  const needs = (): AttackNeeds => marked ? combat.attackNeeds(marked) : 'never';

  function stopHold(): void {
    holding?.fill.remove();
    holding = null;
  }
  function mark(id: number): void {
    if (id !== marked) stopHold();
    marked = id;
    markedName = world.getCreature(id)?.name;
    for (const row of rows()) {
      const on = idOf(row) === id;
      row.classList.toggle('marked', on);
      if (on) { row.setAttribute('aria-current', 'true'); keepInView(row.parentElement!, row); } else row.removeAttribute('aria-current');
    }
    world.onChange?.(); // The white frame around it.
  }
  /** Who left takes the mark along: it goes to the monster nearest in the list, or to nobody. */
  function follow(now: number): void {
    const before = shown;
    shown = rows().map(idOf);
    if (!marked || shown.includes(marked) && (isMonster(marked) || world.getCreature(marked)?.name === markedName)) return;
    const at = before.indexOf(marked);
    const left = shown.filter(isMonster).sort((a, b) => Math.abs(before.indexOf(a) - at) - Math.abs(before.indexOf(b) - at));
    settled = now + SETTLE_MS;
    mark(left[0] ?? 0);
  }
  function drawHints(force = false): void {
    const need = needs(), key = `${marked}:${need}`;
    if (key === drawn && !force) return;
    drawn = key;
    const line: Hint[] = [[['triangle'], 'This tile'], [['circle'], 'Back']];
    if (marked) line.push([['square'], 'More']);
    if (need === 'press') line.push([['cross'], 'Attack']);
    if (need === 'hold') line.push([['cross'], '', 'Attack']);
    // Only for who holds a controller: these names say nothing to a mouse or a finger.
    showHints(hints, padUsed() ? buttonName : null, line);
  }
  const stopNames = onPadChange(() => drawHints(true));

  function attack(held: boolean): void {
    const id = marked;
    if (combat.fight(id, held)) close();
  }
  function cross(now: number): void {
    if (!marked) { say('Choose somebody with up and down.', now); return; }
    const need = needs();
    if (need === 'press') { attack(false); return; }
    if (need === 'never') {
      say(world.creatureKind(marked) === 'player' ? 'Your party and your guild cannot be attacked here.' : 'Nobody can attack this one.', now);
      return;
    }
    const fill = document.createElement('i');
    fill.className = 'battle-fill';
    fill.style.animationDuration = LOSING_HOLD_MS + 'ms';
    rows().find(row => idOf(row) === marked)?.prepend(fill);
    holding = { since: now, fill };
  }
  function more(): void {
    const menu = marked ? host.menu(marked) : null;
    if (!menu) return;
    sheet = showActionSheet({
      title: menu.title, onClose: () => { sheet = null; },
      // Whatever is chosen, the list has done its work. Going back leads to it again.
      actions: menu.actions.map(action => ({ ...action, onSelect: () => { close(); action.onSelect(); } })),
    });
    sheet.el.querySelector('button')?.focus();
  }

  function press(button: PickButton, now: number): void {
    if (button === 'circle') { close(); return; }
    if (button === 'triangle') { close(); host.tile(); return; }
    // The list is up to half a second old: act on what is there now.
    battle.refresh();
    follow(now);
    if (now < settled) return;
    if (button === 'cross') cross(now); else more();
  }
  function close(): void {
    if (closed) return;
    closed = true;
    stopHold();
    mark(0);
    stopNames();
    foot.remove();
    sheet?.close();
    battle.holdOrder(false);
    if (wasHidden) battle.setVisible(false);
    host.closed();
  }

  // A click on a hint. What takes holding cannot be done with a click: it says so.
  foot.addEventListener('pad-input', event => {
    event.preventDefault();
    const { input } = (event as CustomEvent<PadInputDetail>).detail, now = performance.now();
    if (input === 'hold-cross') say(holdText(), now);
    else if (input === 'activate') press('cross', now);
    else if (input === 'back') press('circle', now);
    else if (input === 'square' || input === 'triangle') press(input, now);
  });

  mark(marked);
  drawHints();

  return {
    get markedId() { return marked; },
    get inMenu() { return sheet !== null; },
    update(now, down) {
      if (closed) return;
      follow(now);
      if (holding && !down) {
        stopHold();
        say(holdText(), now);
      } else if (holding && now - holding.since >= LOSING_HOLD_MS) {
        stopHold();
        attack(true);
        if (closed) return;
      }
      if (saidUntil && now >= saidUntil) { said.textContent = ''; saidUntil = 0; }
      drawHints();
    },
    move(direction, now, repeat = false) {
      if (direction !== Direction.North && direction !== Direction.South) return;
      follow(now);
      if (!shown.length) return;
      const by = direction === Direction.North ? -1 : 1, last = shown.length - 1, at = shown.indexOf(marked);
      // From the first name up to the last, where the players are; a held D-pad stops at the ends.
      const next = at < 0 ? by > 0 ? 0 : last : repeat ? Math.max(0, Math.min(last, at + by)) : (at + by + shown.length) % shown.length;
      if (!repeat) settled = -Infinity; // A D-pad still held did not choose this name.
      mark(shown[next]);
      drawHints();
    },
    press,
    close,
  };
}
