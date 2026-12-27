import { closeDialog, dialog, focusFromPad, selectAndBack } from './focus';
import { onPadChange, padInput, type PadInputDetail } from '../ui/gamePanel';
import { savedPhrases, savePhrases } from './quickWords';
import type { GameWorld } from '../GameWorld';

const phrases = ['hi', 'trade', 'yes', 'no', 'bye'];
/** What is said in the middle of a conversation: the next word mostly follows. */
const toNpc = new Set(phrases);

/** The closest NPC within two tiles on the player's floor, the range at which NPCs hear speech. */
export function nearbyNpc(world: GameWorld, isNpc: (id: number) => boolean): string | null {
  let nearest: string | null = null;
  let distance = 3;
  for (const creature of world.getAllCreatures()) {
    if (!isNpc(creature.id) || creature.z !== world.playerZ || !creature.name) continue;
    const steps = Math.max(Math.abs(world.playerX - creature.x), Math.abs(world.playerY - creature.y));
    if (steps < distance) { nearest = creature.name; distance = steps; }
  }
  return nearest;
}

/**
 * Quick phrases (#855): a small panel at the bottom, so the world, the NPC and
 * the chat stay visible. One row of phrases, and below it a field to say
 * something else or keep it. A word for an NPC leaves the panel open.
 */
export function openQuickPhrases(say: (text: string) => void, npc: string | null): void {
  document.querySelectorAll('.phrase-bar').forEach(closeDialog);
  const title = npc ? 'Talk to ' + npc : 'Quick phrases';
  const panel = dialog(title);
  panel.el.classList.add('phrase-bar');
  document.documentElement.classList.add('phrases-open'); // The chat stays in view.
  panel.onClose(() => document.documentElement.classList.remove('phrases-open'));
  const saved = savedPhrases();
  /** The server's can have come while this is open (#965). */
  const fresh = (): void => { saved.splice(0, saved.length, ...savedPhrases()); };
  const row = document.createElement('div');
  row.className = 'phrase-row';
  row.dataset.padRow = '';
  const line = document.createElement('div');
  line.className = 'phrase-line';
  line.dataset.padRow = '';
  panel.el.append(row, line);

  const field = document.createElement('input');
  field.type = 'text';
  field.className = 'gp-field';
  field.maxLength = 255;
  field.placeholder = 'Something else';
  field.setAttribute('aria-label', 'Phrase text');
  line.appendChild(field);
  const send = panel.button('Say', () => {
    const text = field.value.trim();
    if (!text) { field.focus(); return; }
    say(text);
    panel.close();
  }, line);
  const save = panel.button('Save', () => {
    const text = field.value.trim();
    if (!text) { field.focus(); return; }
    fresh();
    if (!phrases.includes(text) && !saved.includes(text)) { saved.push(text); savePhrases(saved); }
    field.value = '';
    draw(text);
  }, line);
  panel.touchButton('Close', panel.close, line).dataset.padBack = '';
  const edit = panel.touchButton('Edit', () => setEditing(!editing), line);
  const remove = panel.touchButton('Remove', () => { const text = selected(); if (text) takeOut(text); }, line);
  panel.el.dataset.padInput = '';
  panel.el.addEventListener('pad-input', event => {
    const { input, keys } = (event as CustomEvent<PadInputDetail>).detail;
    if (input === 'activate' && !keys && (document.activeElement === send || document.activeElement === save) && !field.value.trim()) {
      event.preventDefault();
      focusFromPad(panel.el, field);
      return;
    }
    if (input !== 'triangle' && input !== 'back') return;
    event.preventDefault();
    if (input === 'back') panel.close(); else remove.click();
  });

  let editing = false;
  panel.onClose(onPadChange(() => { if (editing && padInput()) setEditing(false); }));
  function setEditing(on: boolean): void {
    editing = on;
    edit.setAttribute('aria-pressed', String(on));
    edit.hidden = remove.hidden = !saved.length;
    field.placeholder = on ? 'Tap a phrase of your own to change it' : 'Something else';
  }
  function takeOut(text: string): void {
    fresh();
    if (saved.includes(text)) saved.splice(saved.indexOf(text), 1);
    savePhrases(saved);
    field.value = text;
    draw();
  }

  let chosen: string | null = null;
  const selected = () => chosen !== null && saved.includes(chosen) ? chosen : null;
  function choose(text: string | null): void {
    chosen = text;
    remove.disabled = !selected();
    panel.setHints(selected() ? [selectAndBack[0], [['triangle'], 'Remove'], selectAndBack[1]] : selectAndBack);
  }
  function draw(focus = phrases[0]): void {
    setEditing(false);
    row.replaceChildren();
    for (const text of [...phrases, ...saved]) {
      const button = panel.button(text, () => {
        if (editing && saved.includes(text)) { takeOut(text); return; }
        say(text);
        if (!npc || !toNpc.has(text)) panel.close();
      }, row);
      button.addEventListener('focus', () => choose(text));
      if (text === focus) button.focus();
    }
  }
  panel.el.addEventListener('focusin', event => { if (!row.contains(event.target as Node) && event.target !== remove) choose(null); });
  draw();
}
