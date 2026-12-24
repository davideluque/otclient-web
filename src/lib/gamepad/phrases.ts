import { dialog } from './focus';
import type { GameWorld } from '../GameWorld';

const key = 'jamera.pad.phrases';
const basics = ['hi','trade','bye','yes','no'];

function savedPhrases(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(saved) ? saved.filter((s): s is string => typeof s === 'string' && !!s.trim()) : [];
  } catch { return []; }
}

export function openPhrases(say: (text: string) => void, fullChat: () => void) {
  const panel = dialog('Quick phrases');
  const custom = savedPhrases();
  const list = panel.list();
  const field = document.createElement('input');
  field.type = 'text';
  field.className = 'gp-field';
  field.maxLength = 255;
  field.setAttribute('aria-label','Phrase text');
  panel.el.appendChild(field);
  function send(text: string) {
    if (!text) return;
    say(text);
    panel.close();
  }
  function save() {
    try { localStorage.setItem(key,JSON.stringify(custom)); } catch { /* Session storage may be unavailable. */ }
    draw();
  }
  function draw() {
    list.replaceChildren();
    for (const phrase of [...basics,...custom]) {
      const row = document.createElement('div');
      row.className = 'phrase-row';
      list.appendChild(row);
      panel.button(phrase, () => send(phrase), row);
      if (custom.includes(phrase)) panel.button('Remove ' + phrase, () => {
        custom.splice(custom.indexOf(phrase),1);
        save();
        list.querySelector('button')?.focus();
      }, row);
    }
  }
  const actions = panel.el.appendChild(document.createElement('div'));
  actions.className = 'pad-actions';
  panel.button('Say text', () => send(field.value.trim()), actions);
  panel.button('Save phrase', () => {
    const text = field.value.trim();
    if (text && !basics.includes(text) && !custom.includes(text)) { custom.push(text); save(); field.value = ''; }
  }, actions);
  panel.button('Full chat', () => { panel.close(); fullChat(); }, actions);
  panel.touchButton('Close',panel.close,actions).dataset.padBack = '';
  draw();
  list.querySelector('button')?.focus();
}

const npcPhrases = ['hi','trade','yes','no','bye'];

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
 * Contextual quick chat for the bindable Quick chat action: a nearby NPC's
 * conversation phrases come first and stay open for a multi-word exchange,
 * then saved phrases, all wrapped in rows.
 */
export function openQuickChat(say: (text: string) => void, fullChat: () => void, npc: string | null) {
  const panel = dialog('Quick chat');
  const custom = savedPhrases();
  const content = panel.list();
  function save() {
    try { localStorage.setItem(key,JSON.stringify(custom)); } catch { /* Session storage may be unavailable. */ }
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
    field.type = 'text';
    field.className = 'gp-field';
    field.maxLength = 255;
    field.setAttribute('aria-label','Phrase text');
    content.appendChild(field);
    const actions = content.appendChild(document.createElement('div'));
    actions.className = 'pad-actions';
    panel.button('Say text', () => {
      const text = field.value.trim();
      if (text) { say(text); panel.close(); }
    },actions);
    panel.button('Save phrase', () => {
      const text = field.value.trim();
      if (text && !custom.includes(text)) { custom.push(text); save(); }
      draw();
    },actions);
    const back = panel.button('Back',draw,actions);
    back.dataset.padBack = '';
    back.focus();
  }
  function draw() {
    panel.el.classList.add('phrase-grid');
    content.textContent = '';
    if (npc) {
      const row = section('Talk to ' + npc);
      for (const text of npcPhrases) panel.button(text, () => say(text),row);
    }
    if (custom.length) {
      const row = section('My phrases');
      for (const text of custom) panel.button(text, () => { say(text); panel.close(); },row);
    }
    const actions = document.createElement('div');
    actions.className = 'phrase-buttons';
    content.appendChild(actions);
    panel.button('Type…',() => form(false),actions);
    panel.button('Full chat',() => { panel.close(); fullChat(); },actions);
    if (custom.length) panel.button('Edit',() => form(true),actions);
    panel.touchButton('Close',panel.close,actions).dataset.padBack = '';
    content.querySelector('button')?.focus();
  }
  draw();
}
