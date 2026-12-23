import './ui/fonts.css';
import './settings.css';

export type SettingsSection = 'Gameplay' | 'Combat' | 'Display' | 'Controller' | 'Sound' | 'Advanced';
const sections: SettingsSection[] = ['Gameplay', 'Combat', 'Display', 'Controller', 'Sound', 'Advanced'];
interface Entry {
  section: SettingsSection;
  label: string;
  hint?: string;
  /** A hint that changes while the pane exists, e.g. with the controller's button names or the selected option. */
  getHint?: () => string;
  /** Marks an option whose name says everything; see ExplainedSettingsEntry. */
  obvious?: true;
  group?: string;
  visible?: () => boolean;
  getLabel?: () => string;
}
export interface SettingsToggle extends Entry {
  kind: 'toggle'; defaultValue: boolean; get(): boolean; set(value: boolean): void;
}
export interface SettingsSlider extends Entry {
  kind: 'slider'; defaultValue: number; min: number; max: number; step?: number; unit?: string;
  get(): number; set(value: number): void;
}
export interface SettingsChoice extends Entry {
  kind: 'choice'; defaultValue: number; options: ReadonlyArray<{value:number; label:string}>;
  get(): number; set(value:number): void;
}
interface SettingsAction extends Entry {
  kind: 'action'; getValue?: () => string; run(button:HTMLButtonElement): void;
}
export type SettingsEntry = SettingsToggle | SettingsSlider | SettingsChoice | SettingsAction;
export type Explained<T> = T extends unknown ? T & ({hint: string} | {getHint: () => string} | {obvious: true}) : never;
/**
 * An option the game shows: it explains itself in one plain sentence, or its
 * name alone is clear and it says so with `obvious: true`. A new option with
 * neither does not type-check.
 */
export type ExplainedSettingsEntry = Explained<SettingsEntry>;
export function hintOf(entry: SettingsEntry): string {
  return entry.getHint?.() ?? entry.hint ?? '';
}
export interface SettingsPaneHandle {
  readonly el: HTMLElement;
  open(): void;
  refresh(): void;
  close(): void;
  destroy(): void;
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string) {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
}
function button(className: string, label: string) {
  const node = element('button', className, label);
  node.type = 'button';
  return node;
}
export function createSettingsPane(entries: SettingsEntry[], parent: HTMLElement = document.body): SettingsPaneHandle {
  const el = element('div','settings-pane');
  el.setAttribute('role','dialog');
  el.setAttribute('aria-modal','true');
  el.setAttribute('aria-label','Settings');
  const sidebar = element('div','settings-sidebar');
  const head = element('header','settings-head');
  const closeButton = button('settings-close','×');
  closeButton.setAttribute('aria-label','Close settings');
  head.append(element('h1','','Settings'),closeButton);
  const tabs = element('nav','settings-tabs');
  tabs.setAttribute('role','tablist');
  tabs.setAttribute('aria-label','Settings sections');
  sidebar.append(head,tabs);
  const panel = element('main','settings-panel');
  panel.setAttribute('role','tabpanel');
  const title = element('h2','');
  const list = element('div','settings-list');
  const help = element('div','settings-help');
  const legend = element('div','settings-legend');
  legend.hidden = true;
  panel.append(title,list,help,legend);
  el.append(sidebar,panel);
  parent.appendChild(el);

  let section: SettingsSection = 'Display';
  let controllerInput = false;
  // Filled in by the controller (settings-controller) before its first legend.
  let padLabels = {activate:'', back:'', previous:'', next:'', reset:''};
  // A mouse or finger picks either side directly, so only buttons and keys dim the other side.
  let pointerInput = false;
  let legendShown = false;
  let sectionsShown: SettingsSection[] = [];
  let previousFocus: HTMLElement | null = null;
  // The row last focused in each section during this visit, where going back in lands.
  const lastRow = new Map<SettingsSection,SettingsEntry>();
  const nav = new Map<SettingsSection,HTMLButtonElement>();
  const visible = (entry: SettingsEntry) => !entry.visible || entry.visible();
  const active = () => entries.filter(entry => entry.section === section && visible(entry));
  const controls = new Map<SettingsEntry, {row: HTMLElement; focus(): void; sync(): void}>();

  function showHelp(entry?: SettingsEntry) {
    help.textContent = entry ? hintOf(entry) : '';
    const onTab = tabs.contains(document.activeElement);
    el.dataset.focus = pointerInput ? '' : onTab ? 'sections' : panel.contains(document.activeElement) ? 'options' : '';
    if (controllerInput) legendShown = true;
    // Once shown, the legend only turns invisible: hiding it would resize the list under
    // a mouse press, and the release would then land on another row.
    legend.hidden = !legendShown;
    legend.style.visibility = controllerInput ? '' : 'hidden';
    legend.textContent = '';
    if (!legendShown) return;
    function keys(labels:string[], description:string) {
      const group = element('span','');
      for (const key of labels) group.appendChild(element('kbd','',key));
      group.append(description);
      legend.appendChild(group);
    }
    // The main way first: right goes into a section and left comes back out; L1 / R1 is the shortcut.
    if (onTab) {
      keys([tabsAcross() ? '↓' : '→', padLabels.activate], 'Open');
      keys([padLabels.previous, padLabels.next], 'Section');
      keys([padLabels.back], 'Close');
      return;
    }
    if (entry?.kind === 'slider') keys(['←','→'],'Adjust');
    else if (entry?.kind === 'choice') keys(['←','→'],'Change');
    else keys([padLabels.activate], entry?.kind === 'toggle' ? 'Toggle' : 'Open');
    keys(entry?.kind === 'slider' || entry?.kind === 'choice' ? [padLabels.back] : ['←', padLabels.back], 'Sections');
    keys([padLabels.previous, padLabels.next], 'Section');
    if (entry && entry.kind !== 'action') keys([padLabels.reset],'Reset this one');
  }
  /** On a phone the sections are a row of tabs above the options. */
  function tabsAcross() {
    const [first, second] = Array.from(nav.values()).filter(tab => !tab.hidden);
    if (!first || !second) return false;
    const a = first.getBoundingClientRect(), b = second.getBoundingClientRect();
    return b.left > a.left && Math.abs(b.top - a.top) < Math.max(1, a.height / 2);
  }
  function reset(entry: SettingsEntry) {
    if (entry.kind === 'toggle') entry.set(entry.defaultValue);
    else if (entry.kind !== 'action') entry.set(entry.defaultValue);
  }
  function refresh() {
    const previousEntry = focusedEntry();
    const focusedTab = tabs.contains(document.activeElement) ? document.activeElement as HTMLElement : null;
    sectionsShown = sections.filter(name => entries.some(entry => entry.section === name && visible(entry)));
    if (!sectionsShown.includes(section)) section = sectionsShown.includes('Display') ? 'Display' : sectionsShown[0] ?? 'Display';
    title.textContent = section;
    panel.setAttribute('aria-label',section);
    for (const [name, tab] of nav) {
      tab.hidden = !sectionsShown.includes(name);
      tab.setAttribute('aria-selected',String(name === section));
      tab.tabIndex = name === section ? 0 : -1;
    }
    const shown = active();
    for (const [entry, control] of controls) {
      control.row.hidden = !shown.includes(entry);
      control.sync();
    }
    for (const [name, heading] of groups) heading.hidden = !shown.some(entry => entry.group === name);
    resetSection.hidden = !shown.some(entry => entry.kind !== 'action');
    resetSection.textContent = 'Reset ' + section + ' to defaults';
    if (previousEntry && !shown.includes(previousEntry)) firstRow();
    else if (focusedTab?.hidden) nav.get(section)?.focus();
    showHelp(focusedEntry());
  }
  function focusedEntry() {
    return entries.find(entry => controls.get(entry)?.row.contains(document.activeElement));
  }
  function firstRow() {
    const first = active()[0];
    if (first) controls.get(first)?.focus();
    else closeButton.focus();
  }
  function enterSection() {
    const remembered = lastRow.get(section);
    if (remembered && active().includes(remembered)) controls.get(remembered)?.focus();
    else firstRow();
  }
  function select(name: SettingsSection, where: 'tab' | 'row') {
    section = name;
    refresh();
    list.scrollTop = 0;
    if (where === 'row') enterSection();
    else nav.get(name)?.focus();
  }
  const icons: Record<SettingsSection,string> = {
    Gameplay:'M12 3l7 4v5c0 4-3 7-7 9-4-2-7-5-7-9V7z',
    Combat:'M4 17L16 5h4v4L8 21zM4 14l6 6',
    Display:'M3 4h18v13H3zM12 17v4m-5 0h10',
    Controller:'M7 7h10a5 5 0 0 1 5 5v3a3 3 0 0 1-5 2l-2-2H9l-2 2a3 3 0 0 1-5-2v-3a5 5 0 0 1 5-5zM7 10v5m-2.5-2.5h5m5-1h1m1.5 2h1',
    Sound:'M4 9h4l5-4v14l-5-4H4zM16 8a6 6 0 0 1 0 8m2-11a10 10 0 0 1 0 14',
    Advanced:'M3 7h7m5 0h6M3 17h3m5 0h10M10 4h5v6h-5zM6 14h5v6H6z',
  };
  for (const name of sections) {
    const tab = button('',name);
    const icon = document.createElementNS('http://www.w3.org/2000/svg','svg');
    icon.setAttribute('viewBox','0 0 24 24');
    icon.setAttribute('aria-hidden','true');
    const path = document.createElementNS(icon.namespaceURI,'path');
    path.setAttribute('d',icons[name]);
    path.setAttribute('fill','none');
    path.setAttribute('stroke','currentColor');
    path.setAttribute('stroke-width','2');
    path.setAttribute('stroke-linejoin','round');
    path.setAttribute('stroke-linecap','round');
    icon.appendChild(path);
    tab.prepend(icon);
    tab.setAttribute('role','tab');
    tab.addEventListener('click', () => select(name,'tab'));
    nav.set(name,tab);
    tabs.appendChild(tab);
  }
  const groups = new Map<string,HTMLElement>();
  for (const entry of entries) {
    if (entry.group && !groups.has(entry.group)) {
      const group = element('h3','settings-group',entry.group);
      groups.set(entry.group,group);
      list.appendChild(group);
    }
    const row = element('div','settings-row ' + entry.kind);
    const label = element('span','label');
    const hint = element('span','hint');
    let target: HTMLElement;
    let update = () => {};
    if (entry.kind === 'action') {
      const item = button('',entry.label);
      if (entry.getValue) {
        const value = element('span','settings-action-value');
        value.id = 'settings-action-value-' + controls.size;
        item.setAttribute('aria-describedby',value.id);
        item.appendChild(value);
        const getValue = entry.getValue;
        update = () => { value.textContent = getValue(); };
      }
      item.addEventListener('click', () => entry.run(item));
      row.addEventListener('click', event => { if (!item.contains(event.target as Node)) item.click(); });
      target = item;
      row.appendChild(item);
    } else {
      row.appendChild(label);
      if (entry.kind === 'toggle') {
        const toggle = button('settings-switch','');
        toggle.setAttribute('role','switch');
        toggle.addEventListener('click', () => { entry.set(!entry.get()); refresh(); });
        update = () => toggle.setAttribute('aria-checked',String(entry.get()));
        target = toggle;
      } else if (entry.kind === 'slider') {
        const slider = element('input','');
        slider.type = 'range';
        slider.min = String(entry.min); slider.max = String(entry.max); slider.step = String(entry.step ?? 1);
        const value = element('span','value');
        slider.addEventListener('input', () => { entry.set(Number(slider.value)); refresh(); });
        update = () => {
          const n = entry.get();
          value.textContent = n + (entry.unit ?? '');
          slider.value = String(n);
          slider.style.setProperty('--position', 100 * (n - entry.min) / (entry.max-entry.min) + '%');
        };
        target = slider;
        row.append(slider,value);
      } else {
        const choice = element('div','settings-choice');
        choice.setAttribute('role','group');
        const options = entry.options.map(option => {
          const item = button('',option.label);
          item.addEventListener('click', () => { entry.set(option.value); refresh(); });
          choice.appendChild(item);
          return item;
        });
        update = () => entry.options.forEach((option,i) => {
          const selected = option.value === entry.get();
          options[i].setAttribute('aria-pressed',String(selected));
          options[i].tabIndex = selected ? 0 : -1;
        });
        target = choice;
      }
      if (!target.parentElement) row.appendChild(target);
    }
    row.appendChild(hint);
    list.appendChild(row);
    controls.set(entry,{
      row,
      focus() {
        (target.querySelector<HTMLElement>('[aria-pressed=true]') ?? target).focus();
      },
      sync() {
        const text = entry.getLabel?.() ?? entry.label;
        label.textContent = text;
        target.setAttribute('aria-label',text);
        hint.textContent = hintOf(entry);
        hint.hidden = !hint.textContent;
        update();
      },
    });
  }
  const resetSection = button('settings-reset','');
  resetSection.addEventListener('click', () => { active().forEach(reset); refresh(); });
  list.appendChild(resetSection);

  function close() {
    el.classList.remove('open');
    if (previousFocus?.isConnected && !previousFocus.closest('.game-menu-pane:not(.open)') && previousFocus.getClientRects().length) previousFocus.focus();
    else document.querySelector<HTMLElement>('.game-menu-btn')?.focus();
  }
  /** Whether left still has a value to step back to on this row. */
  function canStepLeft(entry: SettingsEntry) {
    if (entry.kind === 'choice') return entry.options.findIndex(option => option.value === entry.get()) > 0;
    if (entry.kind === 'slider') return entry.get() > entry.min;
    return false;
  }
  /**
   * One command from the controller, the TV remote or the arrow keys.
   * `repeat` marks a held direction: holding left stops at the first value,
   * and only a new press goes back to the section list.
   */
  function navigate(action: string, repeat = false) {
    const onTab = tabs.contains(document.activeElement);
    const entry = focusedEntry();
    const across = onTab && tabsAcross();
    const stepSection = (delta: number) => {
      const i = (sectionsShown.indexOf(section) + delta + sectionsShown.length) % sectionsShown.length;
      if (sectionsShown[i]) select(sectionsShown[i], onTab ? 'tab' : 'row');
    };
    if (action === 'back') {
      if (onTab) close(); else nav.get(section)?.focus();
    } else if (action === 'previous' || action === 'next') stepSection(action === 'previous' ? -1 : 1);
    else if (onTab) {
      if (action === 'activate' || action === (across ? 'down' : 'right')) enterSection();
      else if (across ? action === 'left' || action === 'right' : action === 'up' || action === 'down') {
        stepSection(action === 'left' || action === 'up' ? -1 : 1);
      }
    } else if (entry) {
      if (action === 'up' || action === 'down') {
        const rows = active();
        const i = rows.indexOf(entry) + (action === 'up' ? -1 : 1);
        controls.get(rows[Math.max(0,Math.min(rows.length-1,i))])?.focus();
      } else if (action === 'reset') { reset(entry); refresh(); if (entry.kind === 'choice') controls.get(entry)?.focus(); }
      else if (action === 'left' && !canStepLeft(entry)) { if (!repeat) nav.get(section)?.focus(); }
      else if (entry.kind === 'choice' && ['activate','right','left'].includes(action)) {
        const i = entry.options.findIndex(option => option.value === entry.get());
        const n = entry.options.length;
        // ✕ cycles through every option; left and right stop at either end.
        const next = action === 'activate' ? (i + 1) % n : Math.max(0, Math.min(n - 1, i + (action === 'left' ? -1 : 1)));
        if (next !== i) { entry.set(entry.options[next].value); refresh(); }
        controls.get(entry)?.focus();
      } else if (entry.kind === 'slider' && (action === 'left' || action === 'right')) {
        const delta = (entry.step ?? 1) * (action === 'left' ? -1 : 1);
        entry.set(Math.min(entry.max,Math.max(entry.min,entry.get()+delta))); refresh();
      } else if (action === 'activate' && document.activeElement instanceof HTMLElement) document.activeElement.click();
    } else if (action === 'left' && panel.contains(document.activeElement)) nav.get(section)?.focus();
    else if (action === 'activate' && document.activeElement instanceof HTMLElement) document.activeElement.click();
  }
  el.addEventListener('focusin', () => {
    const entry = focusedEntry();
    if (entry) lastRow.set(entry.section, entry);
    showHelp(entry);
  });
  // A mouse pointing at a row explains it without having to click it first.
  list.addEventListener('pointerover', event => {
    if (event.pointerType !== 'mouse') return;
    const row = (event.target as Element).closest('.settings-row');
    const entry = entries.find(item => controls.get(item)?.row === row);
    const shown = entry ?? focusedEntry();
    help.textContent = shown ? hintOf(shown) : '';
  });
  list.addEventListener('pointerleave', () => showHelp(focusedEntry()));
  el.addEventListener('pointerdown', () => { controllerInput = false; pointerInput = true; showHelp(focusedEntry()); });
  el.addEventListener('click', () => {
    // A click on a label or empty panel can move focus to body, outside the modal.
    if (el.classList.contains('open') && document.activeElement === document.body) firstRow();
  });
  el.addEventListener('settings-controller', event => {
    padLabels = (event as CustomEvent<typeof padLabels>).detail;
    controllerInput = true;
    showHelp(focusedEntry());
  });
  el.addEventListener('settings-input', event => {
    const detail = (event as CustomEvent<{action:string; pad:boolean; repeat?:boolean}>).detail;
    controllerInput = detail.pad;
    pointerInput = false;
    navigate(detail.action, detail.repeat);
    showHelp(focusedEntry());
  });
  const commands: Record<string,string> = {ArrowUp:'up',ArrowDown:'down',ArrowLeft:'left',ArrowRight:'right',Enter:'activate',Escape:'back'};
  el.addEventListener('keydown', event => {
    if (event.key === 'Tab') {
      controllerInput = false;
      showHelp(focusedEntry());
      const stops = Array.from(el.querySelectorAll<HTMLElement>('button:enabled,input:enabled,[tabindex="0"]'))
        .filter(item => item.tabIndex >= 0 && item.getClientRects().length);
      const boundary = event.shiftKey ? stops[0] : stops[stops.length-1];
      if (document.activeElement === boundary) {
        event.preventDefault();
        (event.shiftKey ? stops[stops.length-1] : stops[0])?.focus();
      }
      return;
    }
    const action = commands[event.key];
    if (!action || event.defaultPrevented) {
      // Preserve native button and browser shortcuts while keeping held game keys out of the world.
      event.stopPropagation();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    controllerInput = pointerInput = false;
    navigate(action, event.repeat);
    showHelp(focusedEntry());
  });
  closeButton.addEventListener('click',close);
  refresh();
  return {el, refresh, close, open() {
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    controllerInput = pointerInput = legendShown = false;
    lastRow.clear();
    el.classList.add('open');
    refresh();
    // Settings opens on the section list, previewing the first section, like a console menu.
    select(sectionsShown[0] ?? section,'tab');
  }, destroy() { el.remove(); }};
}
