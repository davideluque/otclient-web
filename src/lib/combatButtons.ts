import './combatButtons.css';
import { chase, stand, hand, fist, loot, sword, swordAndShield, shield } from './combatIcons';
import type { GameWorld } from './GameWorld';
import type { InteractionsHandle } from './jamera/interactions';
import type { CombatModesState } from './combatModes';
import type { CombatModesBindingHandle } from './jamera/combatModesBinding';
import { showPopup } from './ui/popup';
import { onPress } from './ui/holdPress';
import { onMousePress } from './ui/mousePress';

type Mode = 'chase' | 'secure';

function label(mode: Mode, on: boolean): string {
  return (mode === 'chase' ? 'Chase' : 'Secure mode') + (on ? ': on' : ': off');
}

export function toggleCombatMode(binding: CombatModesBindingHandle, mode: Mode, announce = false): void {
  binding.update({ [mode]: !binding.modes.state[mode] });
  if (announce) showPopup(label(mode, binding.modes.state[mode]), { ms: 1500 });
}

/** The three fighting styles, under the names the game gives them. */
export const fightingStyles = [
  [1, 'Full attack', 'You hit harder and block less.', sword],
  [2, 'Balanced', 'You give equal weight to attack and defense.', swordAndShield],
  [3, 'Full defense', 'You block more but deal less damage.', shield],
] as const;

const nextStyle = ({ modes }: CombatModesBindingHandle) => fightingStyles[modes.state.fightMode % fightingStyles.length];

/** From one style to the next, and says which one it is now. */
export function nextFightingStyle(binding: CombatModesBindingHandle): void {
  const [fightMode, name] = nextStyle(binding);
  binding.update({ fightMode });
  showPopup('Fighting style: ' + name, { ms: 1500 });
}

/** Only the controller inventory includes the three fighting styles. */
export function createCombatButtons(binding: CombatModesBindingHandle, withStyles = false) {
  const el = document.createElement('div');
  el.className = 'combat-buttons';
  function button(name: string, press: () => void, mousePress = false) {
    const b = el.appendChild(document.createElement('button'));
    b.type = 'button';
    b.className = name;
    b.addEventListener('pointerdown', event => {
      // onMousePress needs the mouseup that cancelling pointerdown would suppress.
      if (!mousePress || event.pointerType !== 'mouse') event.preventDefault();
      event.stopPropagation();
    });
    b.addEventListener('mousedown', event => event.preventDefault());
    b.addEventListener('click', event => event.stopPropagation());
    b.addEventListener('click', press);
    return b;
  }
  const choices = withStyles ? fightingStyles.map(([fightMode, name, hint, icon]) => {
    const b = button('fight', () => binding.update({ fightMode }));
    b.title = name + '. ' + hint;
    b.setAttribute('aria-label', name);
    b.innerHTML = icon;
    return b;
  }) : [];
  // One button for the three: only the column of the computer shows it.
  const style = withStyles ? null : button('style', () => binding.update({ fightMode: nextStyle(binding)[0] }));
  const follow = button('chase', () => toggleCombatMode(binding, 'chase'));
  const safe = button('secure', () => toggleCombatMode(binding, 'secure'));
  const summary = withStyles ? document.createElement('small') : null;
  function draw(b: HTMLButtonElement, mode: Mode, on: boolean, hint: string, icon: string) {
    if (b.getAttribute('aria-pressed') === String(on)) return;
    b.setAttribute('aria-pressed', String(on));
    b.title = label(mode, on) + '. ' + hint;
    b.setAttribute('aria-label', b.title);
    b.innerHTML = icon;
  }
  function update(state: CombatModesState) {
    choices.forEach((b, i) => b.setAttribute('aria-pressed', String(state.fightMode === fightingStyles[i][0])));
    if (style) {
      const [, name, hint, icon] = fightingStyles[state.fightMode - 1];
      style.title = `Fighting style: ${name}. ${hint} Click for ${nextStyle(binding)[1]}.`;
      style.setAttribute('aria-label', 'Fighting style: ' + name);
      style.innerHTML = icon;
    }
    if (summary) summary.textContent = fightingStyles[state.fightMode - 1][1] + (state.chase ? ' · Chase' : ' · Stand')
      + (state.secure ? ' · Secure mode on' : ' · Secure mode off');
    draw(follow, 'chase', state.chase, state.chase ? 'You follow your target.' : 'You do not follow your target.', state.chase ? chase : stand);
    draw(safe, 'secure', state.secure, state.secure ? 'You cannot attack an unmarked player directly.' : 'You can attack an unmarked player.', state.secure ? hand : fist);
  }
  update(binding.modes.state);
  const stop = binding.subscribe(update);
  return { el, buttons: [...choices, follow, safe], summary, button, destroy() { stop(); el.remove(); } };
}

/** On a computer the chat and its last lines start at the same height from the bottom. */
export function showCombatButtons(binding: CombatModesBindingHandle, world: GameWorld,
  containersOn: InteractionsHandle['containersOn'], isBody: (id: number) => boolean | null, openList?: () => void) {
  const pair = createCombatButtons(binding);
  const take = pair.button('loot-nearby', binding.lootNearby, true);
  let mouse: ReturnType<typeof onMousePress> | undefined;
  take.title = 'Loot nearby';
  take.setAttribute('aria-label', take.title);
  take.innerHTML = loot;
  take.hidden = true;
  let revision = -1, x = -1, y = -1, z = -1;
  function updateLoot() {
    if (!binding.canLootNearby) return;
    if (!mouse && binding.lootList?.offered && openList) {
      take.removeEventListener('click', binding.lootNearby);
      mouse = onMousePress(take, press => { if (press === 'right') openList(); });
      onPress(take, binding.lootNearby, openList);
    }
    if (revision === world.tileRevision && x === world.playerX && y === world.playerY && z === world.playerZ) return;
    revision = world.tileRevision;
    x = world.playerX; y = world.playerY; z = world.playerZ;
    for (let i = x - 1; i <= x + 1; i++) for (let j = y - 1; j <= y + 1; j++) {
      if (containersOn({ x: i, y: j, z }).some(thing => isBody(thing.thingId))) {
        take.hidden = false;
        return;
      }
    }
    take.hidden = true;
  }
  updateLoot();
  (document.querySelector('.action-bar') ?? document.body).appendChild(pair.el);
  const chat = [...document.querySelectorAll<HTMLElement>('.chat-glance-stack,.quick-chat')];
  const place = () => pair.el.style.setProperty('--chat-height', Math.max(0, ...chat.map(el => el.offsetHeight)) + 'px');
  const sizes = typeof ResizeObserver === 'function' ? new ResizeObserver(place) : null;
  chat.forEach(el => sizes?.observe(el));
  place();
  return { updateLoot, destroy() { mouse?.destroy(); sizes?.disconnect(); pair.destroy(); } };
}
