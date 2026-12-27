import type { GameWorld } from '../GameWorld';
import type { InteractionsHandle } from '../jamera/interactions';
import { openListWindow, type ListWindowHandle } from '../listWindow';
import type { WirePosition } from '../net/common/types';
import { npcsInEarshot } from '../npcEarshot';
import { RECENT_DAMAGE_MS } from '../gamepad/npcNearby';
import type { PanelButtonName } from '../ui/gamePanel';
import { createLetterBox } from './letterBox';
import { letterText, type Buttons, type Facts, type Letter, type Way } from './letters';
import { openLetter, writeLetter, type LetterWindow } from './letterWindow';
import { letterPicture, pictureUrl } from './pictures';
import { createPostman } from './postman';

const LOOK_MS = 250;
/** How long a body counts as the player's own. */
const KILL_MS = 60_000;

/** The game a character is in. */
export interface LettersGame {
  world: GameWorld;
  targetId(): number;
  interactions(): InteractionsHandle | null;
  isMonster(id: number): boolean;
  isNpc(id: number): boolean;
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
  const box = createLetterBox(), postman = createPostman(box);
  let game: LettersGame | null = null, timer: ReturnType<typeof setInterval> | undefined;
  let shown: LetterWindow | null = null, mailbox: ListWindowHandle | null = null;
  let firstSteps = 0, hp = -1, hurtAt = -Infinity, halfLost = false, newSpells = false;
  /** Where the target stood last, and since when it is no longer the target. */
  let prey: { id: number; at: WirePosition; lostAt: number | null } | null = null;

  const textOf = (letter: Letter): string => { const way = host.way(); return letterText(letter, way, host.buttons(way)); };

  function followTarget(world: GameWorld, targetId: number, now: number): void {
    const creature = targetId ? world.getCreature(targetId) : undefined;
    if (creature && game!.isMonster(targetId)) prey = { id: targetId, at: { x: creature.x, y: creature.y, z: creature.z }, lostAt: null };
    else if (prey) {
      prey.lostAt ??= now;
      if (now - prey.lostAt > KILL_MS) prey = null;
    }
  }
  function facts(now: number): Facts {
    const { world, isMonster, isNpc, isBody, itemName, level } = game!, things = game!.interactions(), targetId = game!.targetId();
    followTarget(world, targetId, now);
    const steps = (at: WirePosition): number => Math.max(Math.abs(at.x - world.playerX), Math.abs(at.y - world.playerY));
    let monster: Facts['monster'] = null;
    for (const creature of world.getAllCreatures()) {
      if (!isMonster(creature.id) || creature.z !== world.playerZ || creature.health <= 0 || !world.canSee(creature)) continue;
      if (steps(creature) <= 1) { monster = 'beside'; break; }
      monster = 'far';
    }
    const around: WirePosition[] = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) around.push({ x: world.playerX + dx, y: world.playerY + dy, z: world.playerZ });
    const kill = prey?.lostAt != null && prey.at.z === world.playerZ && steps(prey.at) <= 1 ? prey.at : null;
    const spellsRead = box.readAt('new-spells');
    return {
      steps: world.selfSteps - firstSteps, level: level() ?? 0, monster, target: targetId !== 0, hurt: now - hurtAt < RECENT_DAMAGE_MS, halfLost, newSpells,
      body: !!kill && !!things?.containersOn(kill).some(thing => isBody(thing.thingId)),
      wayUp: !!things && around.some(at => things.describeTile(at).useVerb === 'Climb'),
      person: npcsInEarshot({ x: world.playerX, y: world.playerY, z: world.playerZ }, world.getAllCreatures(), isNpc).length > 0,
      depot: !!things && around.some(at => things.containersOn(at).some(thing => /\b(depot|locker)\b/i.test(itemName(thing.thingId) ?? ''))),
      sinceSpells: spellsRead === null ? Infinity : Date.now() - spellsRead,
    };
  }
  function look(): void {
    const now = performance.now(), way = host.way(), before = postman.open;
    const letter = postman.look({ now, way, buttons: host.buttons(way), facts: facts(now), free: host.free });
    if (letter === before && !!letter === !!shown) return;
    shown?.close();
    shown = letter && openLetter(letter, () => textOf(letter), host.buttonName, () => {
      postman.read(host.way(), performance.now());
      shown?.close(); shown = null;
    });
  }
  function close(): void { shown?.close(); shown = null; postman.away(performance.now()); }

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
    box.read(letter, host.way());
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
      hp = -1; hurtAt = -Infinity; halfLost = newSpells = false; prey = null;
      timer = setInterval(look, LOOK_MS);
    },
    leave(): void { clearInterval(timer); close(); closeMailbox(); game = null; },
    health(now: number, max: number): void {
      if (hp >= 0 && now < hp) {
        hurtAt = performance.now();
        if (now > 0 && now <= max / 2) halfLost = true;
      }
      hp = now;
    },
    /** The first spells of the vocation have just come. */
    spellsCame(): void { newSpells = true; },
    /** The button for OK was pressed. False: there is no letter, or it came just now, and the press was meant for something else. */
    ok: (): boolean => shown?.ok() ?? false,
    open: (): void => openMailbox(),
    /** For the entry in the menu. */
    mark: () => { const count = box.unread(); return { picture: pictureUrl(count ? 'sealed-letter' : 'open-letter'), count }; },
    again: box.again,
    destroy(): void { this.leave(); window.removeEventListener('storage', otherTab); },
  };
}
export type Letters = ReturnType<typeof createLetters>;
