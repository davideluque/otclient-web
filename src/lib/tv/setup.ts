import './tv.css';
import type { SettingsChoice } from '../settingsPane';
import { HUD_SIZE_K, HUD_SIZE_KEY, parseHudSize, type HudSize } from '../hudSize';
const HUD_DEFAULT: HudSize = 2;

export function configureTV(): SettingsChoice[] {
  const root = document.documentElement;
  const key = 'jamera.tv.textSize';
  let size = 2;
  try {
    const saved = localStorage.getItem(key);
    if (saved === '1' || saved === '3') size = Number(saved);
  } catch { /* Storage is optional. */ }
  root.dataset.tvTextSize = String(size);
  let hudSize = HUD_DEFAULT;
  try { hudSize = parseHudSize(localStorage.getItem(HUD_SIZE_KEY)); } catch { /* Storage is optional. */ }
  const applyHud = () => root.style.setProperty('--hud-k', String(HUD_SIZE_K[hudSize]));
  applyHud();
  document.documentElement.classList.add('tv-layout');
  const resize = () => {
    const style = document.documentElement.style;
    for (const side of ['top','bottom']) style.setProperty('--game-inset-' + side, Math.round(innerHeight * .05) + 'px');
    for (const side of ['left','right']) style.setProperty('--game-inset-' + side, Math.round(innerWidth * .05) + 'px');
  };
  resize();
  window.addEventListener('resize', resize);
  const options = ['Small','Medium','Large'].map((label,i)=>({label,value:i+1}));
  return [{
    kind:'choice', section:'Display', label:'Text size', defaultValue:2,
    options, get: () => size,
    set(value) {
      size = value;
      root.dataset.tvTextSize = String(size);
      try { localStorage.setItem(key,String(size)); } catch { /* Session only. */ }
    },
  }, {
    kind:'choice', section:'Display', label:'Health and mana bars', defaultValue:HUD_DEFAULT,
    options, get: () => hudSize,
    set(value) {
      hudSize = parseHudSize(String(value));
      applyHud();
      try { localStorage.setItem(HUD_SIZE_KEY,String(hudSize)); } catch { /* Session only. */ }
    },
  }];
}

export function rememberField(name: 'account' | 'password', label: string): void {
  const form = document.querySelector<HTMLFormElement>('.jamera-login form');
  if (!form) return;
  const input = form.querySelector<HTMLInputElement>('input[name="' + name + '"]')!;
  const key = 'jamera.tv.' + name;
  const option = document.createElement('label');
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  const showWhileEditing = () => { checkbox.disabled = input.disabled; option.hidden = input.disabled; };
  showWhileEditing();
  new MutationObserver(showWhileEditing).observe(input, { attributes:true, attributeFilter:['disabled'] });
  option.append(checkbox, label);
  form.insertBefore(option, form.querySelector('button'));
  try {
    const saved = localStorage.getItem(key);
    if (saved !== null) { input.value = saved; checkbox.checked = true; }
  } catch { /* Storage disabled. */ }
  checkbox.onchange = () => {
    try { if (!checkbox.checked) localStorage.removeItem(key); } catch { /* Optional. */ }
  };
  form.addEventListener('submit', () => {
    try { if (checkbox.checked) localStorage.setItem(key, input.value); } catch { /* Optional. */ }
  });
}
