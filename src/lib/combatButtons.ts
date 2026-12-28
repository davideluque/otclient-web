import './combatButtons.css';
import { chase, stand, hand, fist, loot } from './combatIcons';
import type { GameWorld } from './GameWorld';
import type { InteractionsHandle } from './jamera/interactions';
import type { CombatModesState } from './combatModes';
import type { CombatModesBindingHandle } from './jamera/combatModesBinding';
import { showPopup } from './ui/popup';

type Mode = 'chase' | 'secure';

function label(mode: Mode, on: boolean): string {
  return (mode === 'chase' ? 'Chase' : 'Secure mode') + (on ? ': on' : ': off');
}

export function toggleCombatMode(binding: CombatModesBindingHandle, mode: Mode, announce = false): void {
  binding.update({ [mode]: !binding.modes.state[mode] });
  if (announce) showPopup(label(mode, binding.modes.state[mode]), { ms: 1500 });
}

/** The same pair on the world and in the controller inventory. */
export function createCombatButtons(binding: CombatModesBindingHandle) {
  const el = document.createElement('div');
  el.className = 'combat-buttons';
  function button(name: string, press: () => void) {
    const b = el.appendChild(document.createElement('button'));
    b.type = 'button';
    b.className = name;
    b.addEventListener('pointerdown', event => { event.preventDefault(); event.stopPropagation(); });
    b.addEventListener('mousedown', event => event.preventDefault());
    b.addEventListener('click', event => {
      event.stopPropagation();
      press();
    });
    return b;
  }
  const follow = button('chase', () => toggleCombatMode(binding, 'chase'));
  const safe = button('secure', () => toggleCombatMode(binding, 'secure'));
  function draw(b: HTMLButtonElement, mode: Mode, on: boolean, hint: string, icon: string) {
    if (b.getAttribute('aria-pressed') === String(on)) return;
    b.setAttribute('aria-pressed', String(on));
    b.title = label(mode, on) + '. ' + hint;
    b.setAttribute('aria-label', b.title);
    b.innerHTML = icon;
  }
  function update(state: CombatModesState) {
    draw(follow, 'chase', state.chase, state.chase ? 'You follow your target.' : 'You do not follow your target.', state.chase ? chase : stand);
    draw(safe, 'secure', state.secure, state.secure ? 'You cannot attack an unmarked player directly.' : 'You can attack an unmarked player.', state.secure ? hand : fist);
  }
  update(binding.modes.state);
  const stop = binding.subscribe(update);
  return { el, buttons: [follow, safe], button, destroy() { stop(); el.remove(); } };
}

/** On a computer the chat and its last lines start at the same height from the bottom. */
export function showCombatButtons(binding: CombatModesBindingHandle, world: GameWorld,
  containersOn: InteractionsHandle['containersOn'], isBody: (id: number) => boolean | null) {
  const pair = createCombatButtons(binding);
  const take = pair.button('loot-nearby', binding.lootNearby);
  take.title = 'Loot nearby';
  take.setAttribute('aria-label', take.title);
  take.innerHTML = loot;
  take.hidden = true;
  let revision = -1, x = -1, y = -1, z = -1;
  function updateLoot() {
    if (!binding.canLootNearby) return;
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
  document.body.appendChild(pair.el);
  const chat = [...document.querySelectorAll<HTMLElement>('.chat-glance-stack,.quick-chat')];
  const place = () => pair.el.style.setProperty('--chat-height', Math.max(0, ...chat.map(el => el.offsetHeight)) + 'px');
  const sizes = typeof ResizeObserver === 'function' ? new ResizeObserver(place) : null;
  chat.forEach(el => sizes?.observe(el));
  place();
  return { updateLoot, destroy() { sizes?.disconnect(); pair.destroy(); } };
}
