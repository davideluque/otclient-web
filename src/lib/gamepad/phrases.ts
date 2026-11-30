import { dialog } from './focus';
import type { GameWorld } from '../GameWorld';

const key = 'jamera.pad.phrases';
const basics = ['hi','trade','yes','no','bye'];

export function nearbyNpc(world: GameWorld, isNpc: (id: number) => boolean): string | null {
  let nearest: string | null = null;
  let distance = 3; // Jamera's default NPC talk radius is two tiles on the same floor.
  for (const creature of world.getAllCreatures()) {
    if (!isNpc(creature.id) || creature.z !== world.playerZ || !creature.name) continue;
    const steps = Math.max(Math.abs(world.playerX-creature.x), Math.abs(world.playerY-creature.y));
    if (steps < distance) { nearest = creature.name; distance = steps; }
  }
  return nearest;
}

function savedPhrases(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(saved) ? saved.filter((s): s is string => typeof s === 'string' && !!s.trim()) : [];
  } catch { return []; }
}

export function openPhrases(say: (text: string) => void, fullChat: () => void, npc: string | null) {
  const panel = dialog('Quick phrases');
  const custom = savedPhrases();
  const content = document.createElement('div');
  panel.el.appendChild(content);
  function save() {
    try { localStorage.setItem(key,JSON.stringify(custom)); } catch { /* Optional local storage. */ }
  }
  function section(title: string) {
    const heading = document.createElement('h3');
    heading.textContent = title;
    const row = document.createElement('div');
    row.className = 'phrase-buttons';
    content.append(heading,row);
    return row;
  }
  function form(edit: boolean) {
    panel.el.classList.remove('phrase-grid');
    content.textContent = '';
    if (edit) {
      const row = section('My phrases');
      for (const text of custom) panel.button('Remove ' + text, () => {
        custom.splice(custom.indexOf(text),1); save(); form(true);
      },row);
    }
    const field = document.createElement('input');
    field.maxLength = 255;
    field.setAttribute('aria-label','Phrase text');
    content.appendChild(field);
    panel.button('Say text', () => {
      if (field.value.trim()) { say(field.value.trim()); panel.close(); }
    },content);
    panel.button('Save phrase', () => {
      const text = field.value.trim();
      if (text && !custom.includes(text)) { custom.push(text); save(); }
      draw();
    },content);
    const back = panel.button('Back',draw,content);
    back.dataset.padBack = '';
    back.focus();
  }
  function draw() {
    panel.el.classList.add('phrase-grid');
    content.textContent = '';
    if (npc) {
      const row = section('Talk to ' + npc);
      for (const text of basics) panel.button(text, () => say(text),row);
    }
    const row = section('My phrases');
    for (const text of custom) panel.button(text, () => { say(text); panel.close(); },row);
    const actions = document.createElement('div');
    content.appendChild(actions);
    panel.button('Type…',() => form(false),actions);
    panel.button('Full chat',() => { panel.close(); fullChat(); },actions);
    panel.button('Edit',() => form(true),actions);
    panel.button('Close',panel.close,actions).dataset.padBack = '';
    content.querySelector('button')?.focus();
  }
  draw();
}
