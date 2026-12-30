import { createBattleList, type BattleEntry, type BattleListHandle, type RowPress } from '../battleList';
import type { GameWorld } from '../GameWorld';
import type { CombatBindingHandle } from './combatBinding';
import type { ActionSheetHandle } from '../actionSheet';
import { buildPartyPacket, inParty, sharedExpAction, type PartyHost } from '../partyActions';
import type { InteractionsHandle } from './interactions';
import { watchPress } from '../pressHold';
import { rememberWindow } from '../openWindows';
import { creatureOnScreen } from './viewport';

/**
 * Live battle list: visible creatures on the player's floor in one order
 * on every screen (see battleOrder), refreshed on a timer (the renderer
 * owns world.onChange).
 * Tapping a monster routes through the combat binding's attackTarget —
 * the red button, the space bar, Attack and the highlight all stay
 * in sync because the combat binding owns the single source of truth.
 */
export interface BattleBindingHandle {
  readonly list: BattleListHandle;
  /** The player's choice. Target picking only changes visibility. */
  setOpen(open: boolean): void;
  setVisible(visible: boolean): void;
  readonly visible: boolean;
  /** While a controller's mark is in the list, nobody changes places. New creatures join at the end. Hiding the list ends it. */
  holdOrder(hold: boolean): void;
  /** Now, instead of with the next turn of the timer. */
  refresh(): void;
  destroy(): void;
}

const REFRESH_MS = 500;
/** Somebody who crosses the edge of the picture comes and goes at once, not at the next refresh. */
const EDGE_MS = 100;

interface BattleFilter {
  include?: (id: number) => boolean;
  /** Also who stands beyond the picture: for a creature the player has chosen. A tap finds the smallest part of one at the edge. */
  beyond?: boolean;
  targetId?: number;
  followId?: number;
  /** Who else stays beyond the picture. */
  keep?: (id: number) => boolean;
}

/** Only the list and an existing fight can keep someone beyond the picture. */
export function battleCreatures(world: GameWorld, { include, beyond, targetId, followId, keep }: BattleFilter = {}) {
  return world.getAllCreatures()
    .filter((c) => c.id !== world.playerCreatureId && c.z === world.playerZ && c.health > 0 && world.canSee(c)
      && (!include || include(c.id)) && (beyond || c.id === targetId || c.id === followId || keep?.(c.id) || creatureOnScreen(world, c)));
}

/** Living neighbours on this floor, nearest first. Ties keep world order. */
export function battleCandidates(world: GameWorld, filter?: BattleFilter) {
  return battleCreatures(world, filter)
    .map((c) => ({
      id: c.id, name: c.name, healthPercent: c.health, skull: c.skull, shield: c.shield, sharedExp: c.sharedExp,
      dist: Math.max(Math.abs(c.x - world.playerX), Math.abs(c.y - world.playerY)),
    }))
    .sort((a, b) => a.dist - b.dist);
}

const PLACE = { monster: 1, player: 2, npc: 3 };

/** The order of the Battle list: the target, the other monsters, the players, the NPCs. Each group keeps the order given. */
export function battleOrder<T extends { id: number }>(near: T[], targetId: number, kind: (id: number) => keyof typeof PLACE): T[] {
  const place = ({ id }: T): number => id === targetId ? 0 : PLACE[kind(id)];
  return [...near].sort((a, b) => place(a) - place(b));
}

export function bindBattleList(
  world: GameWorld,
  combat: () => CombatBindingHandle | null,
  interactions: () => Pick<InteractionsHandle, 'useWithArmed' | 'useWithBattleTarget'> | null = () => null,
  parent: HTMLElement = document.body,
  party?: PartyHost,
  /** The menu of a creature: the same as on the map (#946). */
  openMenu?: (id: number, press: RowPress, lookFirst: boolean) => ActionSheetHandle | null,
): BattleBindingHandle {
  let sheet: ActionSheetHandle | null = null;
  const menu = (id: number, press: RowPress, lookFirst: boolean): boolean => {
    sheet?.close();
    sheet = openMenu?.(id, press, lookFirst) ?? null;
    return !!sheet;
  };
  const list = createBattleList({
    onWhole: () => refresh(),
    onContext: (id, press) => menu(id, press, press.by === 'mouse'),
    onLeaveParty: party ? () => {
      party.send(party.party.buildLeave());
    } : undefined,
    onToggleSharedExp: party ? () => {
      const [toggle] = sharedExpAction(party.party, party.selfShield(), party.selfSharedExp?.());
      if (toggle) party.send(buildPartyPacket(party.party, toggle));
    } : undefined,
    // With a rune/use-with item armed, the row is the target, not an attack.
    onSelect: (id, press) => {
      const use = interactions();
      if (use?.useWithArmed) use.useWithBattleTarget(id);
      else if (world.creatureKind(id) === 'monster') combat()?.attackTarget(id);
      else menu(id, press, false);
    },
    // The menu toggle reads `visible` back, so ✕ stays in sync for free.
    onClose: () => setOpen(false),
  }, parent);

  const press = watchPress(list.el);
  let marked = false;
  let shown: BattleEntry[] = [];
  let around = '', refreshedAt = 0;
  const filter = (): BattleFilter => {
    // A press still counts for who walks out of the picture under it, and so does the controller's mark.
    const picked = marked ? Number(list.el.querySelector<HTMLElement>('.marked')?.dataset.id) : 0;
    return { targetId: combat()?.targetId ?? 0, followId: combat()?.followId ?? 0,
      keep: id => id === picked || press.held && shown.some(entry => entry.id === id) };
  };
  const whoIsThere = (): string => battleCreatures(world, filter()).map(({ id }) => id).join();

  const refresh = (): void => {
    around = whoIsThere();
    refreshedAt = performance.now();
    // Nobody changes places under a finger, the mouse or the controller's mark.
    const { held } = press, still = marked || held;
    const { targetId = 0, followId = 0 } = combat() ?? {};
    const near = battleCandidates(world, filter()), places = new Map(shown.map(({ id }, place) => [id, place]));
    // The target and whoever is followed always have their row, also in a crowd.
    // The nearest of all kinds are in the list, so that a crowd of monsters pushes no player out of it.
    const listed = list.whole ? near : near.filter(({ id }, nearer) => nearer < 25 || id === targetId || id === followId || still && places.has(id));
    const entries: BattleEntry[] = battleOrder(listed, targetId, id => world.creatureKind(id))
      .map((entry) => ({ ...entry, targeted: entry.id === targetId, followed: entry.id === followId }));
    if (held) {
      // Who is gone keeps an empty place, or the others would move up under the finger. The controller's mark goes
      // by the creature and not by the place, so it needs none.
      const there = new Set(entries.map(({ id }) => id));
      for (const entry of shown) if (!there.has(entry.id)) entries.push({ ...entry, gone: true, targeted: false, followed: false });
    }
    if (still) {
      const place = ({ id }: BattleEntry): number => places.get(id) ?? places.size;
      entries.sort((a, b) => place(a) - place(b));
    }
    shown = entries;
    list.setEntries(entries, near.length, still);
    // The party's buttons stand above the rows and would push them down.
    if (party && !still) {
      const selfShield = party.selfShield();
      list.setInParty(inParty(selfShield));
      list.setSharedExpLabel(sharedExpAction(party.party, selfShield, party.selfSharedExp?.())[0]?.label ?? null);
    }
  };

  function setOpen(open: boolean): void {
    rememberWindow('battle', open);
    setVisible(open);
  }

  function setVisible(visible: boolean): void {
    if (visible === list.visible) return;
    list.setVisible(visible);
    // Nothing is held on a list that is not there, and the release may go elsewhere.
    press.reset();
    marked = false;
    if (visible) refresh(); // It stood still while it was hidden.
  }

  refresh();
  combat()?.onTarget?.(() => { if (list.visible) refresh(); });
  const timer = setInterval(() => {
    if (list.visible && (performance.now() - refreshedAt >= REFRESH_MS || whoIsThere() !== around)) refresh();
  }, EDGE_MS);

  return {
    list,
    get visible() { return list.visible; },
    setOpen,
    setVisible,
    refresh,
    holdOrder: (hold) => {
      marked = hold;
      if (!hold && list.visible) refresh();
    },
    destroy: () => {
      clearInterval(timer);
      press.destroy();
      sheet?.close();
      list.destroy();
    },
  };
}
