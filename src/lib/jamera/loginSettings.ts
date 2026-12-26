import type { SettingsChoice, SettingsToggle } from '../settingsPane';

type Entry = SettingsChoice | SettingsToggle;

/** Lucide "settings", ISC licence. */
const cog = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>';

/**
 * The cog in the corner of the login page: the few settings a player wants
 * before the game, a row of buttons for each. They are the game's own settings
 * (Settings has them too), so both always say the same.
 */
export function createLoginSettings(entries: readonly { entry: Entry; label: string }[], corner: HTMLElement) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'gp-button login-cog';
  button.innerHTML = cog;
  button.title = 'Settings';
  button.setAttribute('aria-label', 'Settings');
  button.setAttribute('aria-expanded', 'false');
  const panel = document.createElement('section');
  panel.className = 'gp-panel login-settings';
  panel.hidden = true;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Settings');
  const title = panel.appendChild(document.createElement('h2'));
  title.className = 'gp-title';
  title.textContent = 'Settings';
  const draws = entries.map(({ entry, label }) => {
    const row = panel.appendChild(document.createElement('div'));
    row.className = 'login-setting';
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', label);
    row.appendChild(document.createElement('span')).textContent = label;
    const options = entry.kind === 'toggle' ? [{ value: 1, label: 'On' }, { value: 0, label: 'Off' }] : entry.options;
    row.classList.toggle('many', options.length > 3);
    const buttons = options.map(option => {
      const item = row.appendChild(document.createElement('button'));
      item.type = 'button';
      item.className = 'gp-button';
      item.textContent = option.label;
      item.addEventListener('click', () => {
        if (entry.kind === 'toggle') entry.set(option.value === 1); else entry.set(option.value);
        draw();
      });
      return item;
    });
    return () => {
      row.hidden = entry.visible?.() === false;
      options.forEach((option, i) => buttons[i].setAttribute('aria-pressed', String(option.value === Number(entry.get()))));
    };
  });
  const done = panel.appendChild(document.createElement('button'));
  done.type = 'button';
  done.className = 'gp-button';
  done.textContent = 'Done';
  done.dataset.padBack = '';
  function draw(): void { for (const one of draws) one(); }
  function show(open: boolean): void {
    if (open === !panel.hidden) return;
    panel.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    if (open) {
      draw();
      panel.querySelector<HTMLElement>('.login-setting:not([hidden]) [aria-pressed=true]')?.focus();
    } else button.focus();
  }
  button.addEventListener('click', () => show(panel.hidden === true));
  done.addEventListener('click', () => show(false));
  panel.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    show(false);
  });
  const outside = (event: Event) => {
    if (!panel.hidden && event.target instanceof Node && !panel.contains(event.target) && !button.contains(event.target)) show(false);
  };
  document.addEventListener('pointerdown', outside);
  corner.append(button, panel);
  return { draw, destroy: () => document.removeEventListener('pointerdown', outside) };
}
