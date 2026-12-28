import type { GameWorld, WorldCreature } from '../GameWorld';
import type { OpenContainer } from '../containers';
import { COMBAT_MONSTER_RANGE } from '../npcNearby';
import type { TileChoice } from '../gamepad/worldAim';
import { itemHotkeys } from '../items/hotkeyItems';
import type { InteractionsHandle, TileActions } from '../jamera/interactions';
import { openListWindow, type ListWindowHandle } from '../listWindow';
import type { MapTileItem, WirePosition } from '../net/common/types';
import { hearingOf, npcsInEarshot } from '../npcEarshot';
import type { PanelButtonName } from '../ui/gamePanel';
import { classicControls } from '../ui/mouseRules';
import { createHintLine } from './hintLine';
import { chooseHint, SHOW_MS, type HintFacts, type Showing } from './hints';
import { createLetterBox } from './letterBox';
import { letterText, type Buttons, type Letter, type Way } from './letters';
import { openLetter, writeLetter, type LetterWindow } from './letterWindow';
import { letterPicture, pictureUrl } from './pictures';
import { createPostman } from './postman';

const LOOK_MS = 250;
/** How long a body counts as the player's own. */
const KILL_MS = 60_000;
/** So long after the last damage it is no quiet moment. */
const HURT_MS = 5000;
/** A death, the mark on the body and the end of the fight come one after the other. */
const DEATH_MS = 2000;
/** Allow a short walk up to the thing and the server's reply. */
const USE_MS = 5000;

/** The game a character is in. */
export interface LettersGame {
  world: GameWorld;
  targetId(): number;
  fighting(): boolean;
  padTarget(): TileChoice | null;
  canLoot(): boolean;
  hotkeys: readonly string[];
  interactions(): InteractionsHandle | null;
  isMonster(id: number): boolean;
  isNpc(id: number): boolean;
  isRope(itemId: number): boolean;
  isBody(itemId: number): boolean | null;
  itemName(id: number): string | null;
  level(): number | null;
}
export interface LettersHost {
  way(): Way;
  buttons(way: Way): Buttons;
  buttonName(): PanelButtonName | null;
  /** No window is open, nobody types and nothing waits for a target. */
  free(): boolean;
}

/** The letters with tips for new players (#1043): when one comes, and the mailbox to read them again. */
export function createLetters(host: LettersHost) {
  const box = createLetterBox(), postman = createPostman(box), line = createHintLine();
  let showing: Showing | null = null, entered = 0, maxHp = 0;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  let enemy: { id: number; since: number } | null = null;
  let used: { deed: 'door' | 'ladder' | 'rope'; at: WirePosition; when: number } | null = null;
  let backpack: Readonly<MapTileItem> | undefined, contents: readonly MapTileItem[] = [];
  let game: LettersGame | null = null, timer: ReturnType<typeof setInterval> | undefined;
  let shown: LetterWindow | null = null, mailbox: ListWindowHandle | null = null;
  let firstSteps = 0, hp = -1, hurtAt = -Infinity, halfLost = false, newSpells = false;
  /** The last target, and since when it is none any more. */
  let prey: { creature: WorldCreature; lostAt: number | null } | null = null;
  /** The player's last kill. */
  let kill: { at: WirePosition; when: number; bodyAt?: number } | null = null;

  const textOf = (letter: Letter): string => { const way = host.way(); return letterText(letter, way, host.buttons(way)); };

  function followTarget(world: GameWorld, targetId: number, now: number): void {
    const creature = targetId ? world.getCreature(targetId) : undefined;
    const before = prey;
    if (creature && game!.isMonster(targetId)) prey = { creature, lostAt: null };
    else if (prey) prey.lostAt ??= now;
    if (before && before.creature.id !== targetId) {
      // The loot mark lasts only a moment. Check it here, before waiting for quiet.
      const { health, x, y, z } = before.creature;
      if (health <= 0 && world.mayLootAt({ x, y, z }) !== false) {
        kill = { at: { x, y, z }, when: now };
        if (prey === before) prey = null;
      } else if (prey === before && now - prey.lostAt! > DEATH_MS) prey = null;
    }
    if (kill && now - kill.when > KILL_MS) kill = null;
  }
  const depot = (name: string | null) => /\b(depot|locker)\b/i.test(name ?? '');

  /** The server only describes an open bag. Keep the last contents of this backpack when the window closes. */
  function bags(worn: Readonly<MapTileItem> | undefined, windows: OpenContainer[]): void {
    if (!game) return;
    if (worn !== backpack) { backpack = worn; contents = []; }
    for (const bag of windows) {
      if (game.isBody(bag.itemId)) box.did('loot');
      else if (depot(game.itemName(bag.itemId)) || depot(bag.name)) box.did('depot');
      else if (bag.fromWornSlot && !bag.hasParent && bag.itemId === worn?.id) contents = bag.items;
    }
  }

  function facts(now: number, way: Way, targetId: number): HintFacts {
    const { world, isMonster, isNpc, isBody, isRope, itemName, level, hotkeys } = game!, things = game!.interactions();
    const self = { x: world.playerX, y: world.playerY, z: world.playerZ };
    const steps = (at: WirePosition): number => Math.max(Math.abs(at.x - self.x), Math.abs(at.y - self.y));
    const creatures = world.getAllCreatures();
    let monster = false, near: WorldCreature | undefined;
    for (const c of creatures) {
      if (!isMonster(c.id) || c.z !== self.z || c.health <= 0 || !world.canSee(c)) continue;
      monster = true;
      if (steps(c) <= COMBAT_MONSTER_RANGE && (!near || steps(c) < steps(near))) near = c;
    }
    if (!near) enemy = null;
    else if (near.id !== enemy?.id) enemy = { id: near.id, since: now };
    const body = !!kill && kill.at.z === self.z && !!things?.containersOn(kill.at).some(thing => isBody(thing.thingId));
    if (kill) kill.bodyAt = body ? kill.bodyAt ?? now : undefined;

    // Check the result of a use. A locked door or a refused climb teaches nothing.
    if (used) {
      const { at, deed, when } = used;
      if (now - when > USE_MS) used = null;
      else if (deed === 'door' ? things?.describeTile(at).useVerb === 'Close' : at.z !== self.z && steps(at) <= 1) {
        box.did(deed);
        used = null;
      }
    }
    const around: WirePosition[] = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) around.push({ x: self.x + dx, y: self.y + dy, z: self.z });
    let tiles: TileActions[] | undefined;
    const all = () => tiles ??= things ? around.map(at => things.describeTile(at)) : [];
    // The controller can only use the thing its prompt points at.
    const aim = way === 'pad' ? game!.padTarget() : null;
    const nearby = () => way !== 'pad' ? all() : aim?.method === 'use' ? [aim.tile] : [];
    let free: boolean | undefined;
    return {
      now: Date.now(), playing: now - entered, hp, maxHp, fighting: game!.fighting(),
      get free() { return free ??= host.free(); },
      steps: world.selfSteps - firstSteps, level: level() ?? 0, monster, target: targetId !== 0, hurt: now - hurtAt < HURT_MS, halfLost, newSpells,
      enemy: near?.name ?? '', nearFor: enemy ? now - enemy.since : 0,
      bodyFor: kill?.bodyAt && (way !== 'pad' || game!.canLoot()) ? now - kill.bodyAt : 0,
      body: body && !!kill && steps(kill.at) <= 1,
      get wayUp() { return all().some(tile => tile.useVerb === 'Climb'); },
      get ladder() {
        const tile = nearby().find(tile => tile.useVerb === 'Climb' && !tile.ropeSpot);
        if (!tile) return '';
        return tile.useTarget && /grate/i.test(itemName(tile.useTarget.thingId) ?? '') ? 'sewer grate' : 'ladder';
      },
      get rope() {
        if (nearby().some(tile => tile.ropeSpot && tile.useVerb === 'Climb')) return 'with';
        if (!all().some(tile => tile.ropeSpot && tile.useVerb !== 'Climb')) return null;
        return contents.some(item => isRope(item.id)) ? 'bag' : 'without';
      },
      get door() { return nearby().some(tile => tile.useVerb === 'Open' && tile.use === 'use'); },
      get person() { return npcsInEarshot(self, creatures, isNpc, hearingOf(world).surely).length > 0; },
      get npc() {
        if (way !== 'pad') return npcsInEarshot(self, creatures, isNpc, 1)[0] ?? '';
        return aim?.npcId && steps(aim.position) <= 1 ? world.getCreature(aim.npcId)?.name ?? '' : '';
      },
      get food() { return contents.some(item => things?.useVerbOf(item.id) === 'Eat'); },
      get item() {
        for (const item of contents) {
          const kind = /\b(potion|rune)$/i.exec(itemName(item.id) ?? '')?.[1];
          if (!kind) continue;
          const choices = itemHotkeys('', item);
          if (choices.length && !choices.some(word => hotkeys.includes(word))) return kind.toLowerCase();
        }
        return '';
      },
      get depot() {
        if (way === 'pad') return nearby().some(tile => tile.use === 'open' && tile.useTarget && depot(itemName(tile.useTarget.thingId)));
        return !!things && around.some(at => things.containersOn(at).some(thing => depot(itemName(thing.thingId))));
      },
    };
  }
  function hideHint(): void {
    if (!showing) return;
    clearTimeout(expiry);
    showing = null;
    line.close();
    box.hidden(Date.now());
  }
  function look(): void {
    if (mailbox || !showing && !postman.open && !box.hints.enabled && postman.done() && !used) return;
    const now = performance.now(), way = host.way(), before = postman.open, buttons = host.buttons(way);
    const targetId = game!.targetId();
    followTarget(game!.world, targetId, now);
    const here = facts(now, way, targetId);
    const letter = postman.look({ now, buttons, facts: here, free: () => here.free });
    const next = !letter && chooseHint(here, box.hints, way, buttons, classicControls(), showing);
    if (!next) hideHint();
    else {
      if (!showing) {
        showing = { hint: next.hint, since: here.now };
        box.shown(next.hint.id, here.now);
        expiry = setTimeout(hideHint, SHOW_MS);
      }
      line.show(next.text, host.buttonName());
    }
    if (letter === before) { shown?.refresh(); return; }
    shown?.close();
    shown = letter && openLetter(letter, () => textOf(letter), host.buttonName, () => {
      postman.read(performance.now());
      shown?.close(); shown = null;
    });
  }
  function closeLetter(): void { shown?.close(); shown = null; postman.away(performance.now()); }
  function close(): void { hideHint(); closeLetter(); }

  function openMailbox(at = 0): void {
    mailbox?.destroy();
    const letters = box.list();
    mailbox = openListWindow({
      title: 'Letters',
      text: letters.length ? undefined : 'No letters yet. They come while you play.',
      rows: letters.map(letter => ({ label: letter.title, picture: pictureUrl(box.isRead(letter) ? 'open-letter' : 'sealed-letter'), note: box.isRead(letter) ? undefined : 'New' })),
      selected: at, open: row => openOne(letters[row], row), back: closeMailbox, backLabel: 'Close',
    }, host.buttonName);
  }
  function openOne(letter: Letter, row: number): void {
    mailbox?.destroy();
    box.read(letter);
    mailbox = openListWindow({
      title: letter.title,
      write: el => {
        const words = document.createElement('div');
        writeLetter(words, textOf(letter), host.buttonName());
        el.replaceChildren(letterPicture(letter.picture), words);
      },
      back: () => openMailbox(row), backLabel: 'Back',
    }, host.buttonName);
  }
  function closeMailbox(): void { mailbox?.destroy(); mailbox = null; }
  const otherTab = (event: StorageEvent): void => box.savedElsewhere(event.key);
  window.addEventListener('storage', otherTab);

  return {
    enter(next: LettersGame): void {
      this.leave();
      game = next;
      firstSteps = next.world.selfSteps;
      entered = performance.now();
      maxHp = 0; enemy = used = null; backpack = undefined; contents = [];
      hp = -1; hurtAt = -Infinity; halfLost = newSpells = false; prey = kill = null;
      timer = setInterval(look, LOOK_MS);
    },
    leave(): void { clearInterval(timer); close(); closeMailbox(); game = null; },
    health(now: number, max: number): void {
      if (hp >= 0 && now < hp) {
        hurtAt = performance.now();
        closeLetter();
        // How to fight back is for exactly this moment.
        if (showing?.hint.id !== 'attack') hideHint();
        if (now > 0 && now <= max / 2) halfLost = true;
      }
      hp = now;
      maxHp = max;
    },
    /** The first spells of the vocation have just come. */
    spellsCame(): void { newSpells = true; },
    /** Whether the button for OK reads a letter now. Not when there is none, or it came just now and the press was meant for something else. */
    ready: (): boolean => shown?.ready() ?? false,
    ok: (): boolean => shown?.ok() ?? false,
    open(): void { close(); openMailbox(); },
    /** For the entry in the menu. */
    mark: () => { const count = box.unread(); return { picture: pictureUrl(count ? 'sealed-letter' : 'open-letter'), count }; },
    bags,
    used(id: number, at?: WirePosition): void {
      const verb = game?.interactions()?.useVerbOf(id);
      if (verb === 'Eat') box.did('eat');
      if (at && (verb === 'Climb' || verb === 'Open')) used = { deed: verb === 'Climb' ? 'ladder' : 'door', at, when: performance.now() };
    },
    roped(at: WirePosition): void { used = { deed: 'rope', at, when: performance.now() }; },
    did: box.did,
    enabled: () => box.hints.enabled,
    enable(on: boolean): void { if (!on) hideHint(); box.enable(on); },
    again(): void { hideHint(); box.again(); },
    destroy(): void { this.leave(); window.removeEventListener('storage', otherTab); },
  };
}
export type Letters = ReturnType<typeof createLetters>;
