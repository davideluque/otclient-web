import { dialog } from './focus';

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
  const list = document.createElement('div');
  panel.el.appendChild(list);
  const field = document.createElement('input');
  field.type = 'text';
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
      list.appendChild(row);
      panel.button(phrase, () => send(phrase), row);
      if (custom.includes(phrase)) panel.button('Remove ' + phrase, () => {
        custom.splice(custom.indexOf(phrase),1);
        save();
        list.querySelector('button')?.focus();
      }, row);
    }
  }
  panel.button('Say text', () => send(field.value.trim()));
  panel.button('Save phrase', () => {
    const text = field.value.trim();
    if (text && !basics.includes(text) && !custom.includes(text)) { custom.push(text); save(); field.value = ''; }
  });
  panel.button('Full chat', () => { panel.close(); fullChat(); });
  panel.button('Close',panel.close).dataset.padBack = '';
  draw();
  list.querySelector('button')?.focus();
}

