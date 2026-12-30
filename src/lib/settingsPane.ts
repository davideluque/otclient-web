import {
  keepInView, keyBadge, namedText, onPadChange, padHas, padInput, showHints, showNamedText, updateFade, watchFade,
  type Hint, type PadInput, type PadInputDetail, type PanelButtonName,
} from './ui/gamePanel';
import { isBigScreen } from './screenLayout';
import './settings.css';

export type SettingsSection = 'Gameplay' | 'Display' | 'Sound' | 'Advanced';
const sections: SettingsSection[] = ['Gameplay', 'Display', 'Sound', 'Advanced'];
interface Entry {
  section: SettingsSection;
  /** Neighbours with the same group stand under one heading. */
  group?: string;
  /** Label and hint name controller buttons as `{cross}`: the pane writes the name of the pad in use. */
  label: string;
  hint?: string;
  /** A hint that changes while the pane exists, e.g. with the selected option. */
  getHint?: () => string;
  /** Marks an option whose name says everything; see ExplainedSettingsEntry. */
  obvious?: true;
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
 * An option the game shows: it explains itself in one or two plain sentences, or its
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
/** A line at the bottom right of a section, above the explanation, that only tells something. It cannot be selected. */
export interface SettingsFact { section: SettingsSection; text(): string }
export interface SettingsPaneOptions {
  facts?: readonly SettingsFact[];
  /** Names the buttons of the pad in use, or null without one. */
  buttonName?: () => PanelButtonName | null;
}

export function settingsFrame(title: string, back: string) {
  const el = element('div','settings-pane');
  el.dataset.padInput = '';
  el.setAttribute('role','dialog');
  el.setAttribute('aria-modal','true');
  el.setAttribute('aria-label',title);
  const panel = element('div','gp-panel settings-panel');
  const head = element('header','gp-head settings-head');
  const closeButton = button('gp-close','×');
  closeButton.setAttribute('aria-label',back);
  head.append(element('h1','gp-title',title),closeButton);
  panel.append(head);
  el.appendChild(panel);
  el.addEventListener('keydown', event => {
    if (event.key !== 'Tab') return;
    const stops = Array.from(el.querySelectorAll<HTMLElement>('button:enabled,input:enabled'))
      .filter(item => item.tabIndex >= 0 && item.getClientRects().length);
    const boundary = event.shiftKey ? stops[0] : stops[stops.length-1];
    if (document.activeElement === boundary) {
      event.preventDefault();
      (event.shiftKey ? stops[stops.length-1] : stops[0])?.focus();
    }
  });
  return { el, panel, closeButton };
}

/**
 * Settings (#748): sections on tabs, one setting selected, its value changed
 * in place and explained at the bottom. A controller, a keyboard, the TV
 * remote, a mouse and a finger all work the same rows.
 */
export function createSettingsPane(entries: SettingsEntry[], parent: HTMLElement = document.body,
  opts: SettingsPaneOptions = {}): SettingsPaneHandle {
  const { el, panel, closeButton } = settingsFrame('Settings', 'Close settings');
  const tabs = element('nav','gp-tabs settings-tabs');
  tabs.setAttribute('role','tablist');
  tabs.setAttribute('aria-label','Settings sections');
  const list = element('div','gp-list settings-list');
  list.setAttribute('role','tabpanel');
  const help = element('div','settings-help');
  help.id = 'settings-help';
  const hints = element('p','gp-hints');
  const facts = (opts.facts ?? []).map(({section: of, text}) => ({of, text, node: element('p','settings-fact')}));
  panel.append(tabs,list,...facts.map(({node}) => node),help,hints);
  parent.appendChild(el);

  let section: SettingsSection = 'Display';
  let sectionsShown: SettingsSection[] = [];
  let previousFocus: HTMLElement | null = null;
  /** The selected setting of each section, during this visit. */
  const selected = new Map<SettingsSection,SettingsEntry>();
  /** Steps taken by the press still held. */
  let held = 0;
  const nav = new Map<SettingsSection,HTMLButtonElement>();
  /** Too many options to stand side by side: one is in view, with a step to either side. */
  const isLong = (entry: SettingsEntry) => entry.kind === 'choice' && entry.options.length > 4;
  const visible = (entry: SettingsEntry) => !entry.visible || entry.visible();
  const active = () => entries.filter(entry => entry.section === section && visible(entry));
  const isOpen = () => el.classList.contains('open');
  const name = () => opts.buttonName?.() ?? null;
  const controls = new Map<SettingsEntry, {row: HTMLElement; value: HTMLElement | null; target: HTMLElement; focus(): void; sync(): void}>();

  function current(): SettingsEntry | undefined {
    const shown = active(), chosen = selected.get(section);
    return chosen && shown.includes(chosen) ? chosen : shown[0];
  }
  function focusedEntry() {
    return entries.find(entry => controls.get(entry)?.row.contains(document.activeElement));
  }
  let byFinger = false;
  list.addEventListener('pointerdown', event => { byFinger = event.pointerType === 'touch' && !isBigScreen(); });
  function explain(entry?: SettingsEntry) {
    if (byFinger && entry && !padInput()) {
      const row = controls.get(entry)!.row.getBoundingClientRect(), view = list.getBoundingClientRect();
      if (row.bottom <= view.top || row.top >= view.bottom) entry = undefined;
    }
    showNamedText(help, entry ? hintOf(entry) : '', name());
  }

  /** Draws what depends on the selection and the pad; the values stay. */
  function draw() {
    const pad = padInput() ? name() : null;
    for (const badge of tabs.querySelectorAll('.gp-key')) badge.remove();
    if (pad) {
      if (padHas('l1')) tabs.prepend(keyBadge(pad('l1')));
      if (padHas('r1')) tabs.append(keyBadge(pad('r1')));
    }
    const tab = nav.get(section);
    if (tab) { // On a narrow phone the sections scroll sideways.
      const from = tabs.getBoundingClientRect(), at = tab.getBoundingClientRect();
      tabs.scrollLeft += at.left + at.width / 2 - from.left - from.width / 2;
    }
    const chosen = current();
    for (const step of list.querySelectorAll('.settings-step')) step.remove();
    for (const [entry, {row, value, target}] of controls) {
      const steps = entry.kind !== 'toggle' && (pad ? entry === chosen : isLong(entry)); // On and off both stand there.
      row.classList.toggle('selected', entry === chosen);
      if (entry === chosen) target.setAttribute('aria-describedby', help.id); else target.removeAttribute('aria-describedby');
      if (!steps || !value) continue;
      for (const by of [-1, 1] as const) {
        const step = button('settings-step ' + (by < 0 ? 'less' : 'more'),'');
        step.tabIndex = -1;
        step.setAttribute('aria-label', by < 0 ? 'Previous' : 'Next');
        step.textContent = by < 0 ? '‹' : '›';
        step.addEventListener('mousedown', event => event.preventDefault()); // A new focus draws the steps again, and the click would miss.
        step.addEventListener('click', () => change(entry, by, false));
        if (by < 0) value.prepend(step); else value.append(step);
      }
    }
    explain(chosen);
    const line: Hint[] = [];
    if (chosen?.kind === 'action') line.push([['cross'],'Open']);
    if (chosen && chosen.kind !== 'action' && padHas('l2') && padHas('r2')) line.push([['l2','r2'],'Change']);
    if (chosen?.kind === 'toggle') line.push([['cross'],chosen.get() ? 'Turn off' : 'Turn on']);
    if (chosen && chosen.kind !== 'action' && chosen.get() !== chosen.defaultValue) line.push([['triangle'],'Reset']);
    line.push([['circle'],'Back']);
    showHints(hints, pad, line);
  }
  function refresh() {
    const focused = focusedEntry();
    const focusedTab = tabs.contains(document.activeElement);
    sectionsShown = sections.filter(name => entries.some(entry => entry.section === name && visible(entry)));
    if (!sectionsShown.includes(section)) section = sectionsShown.includes('Display') ? 'Display' : sectionsShown[0] ?? 'Display';
    list.setAttribute('aria-label',section);
    for (const [name, tab] of nav) {
      tab.hidden = !sectionsShown.includes(name);
      tab.setAttribute('aria-selected',String(name === section));
      tab.tabIndex = name === section ? 0 : -1;
    }
    for (const {of, text, node} of facts) { node.hidden = of !== section; node.textContent = text(); }
    const shown = active();
    for (const [entry, control] of controls) {
      control.row.hidden = !shown.includes(entry);
      control.sync();
    }
    shown.forEach((entry, i) => controls.get(entry)!.row.classList.toggle('ends', shown[i + 1]?.group !== entry.group));
    let first = true;
    for (const {node, section: of, group} of headings) {
      node.hidden = of !== section || !shown.some(entry => entry.group === group);
      node.classList.toggle('first', first && !node.hidden);
      if (!node.hidden) first = false;
    }
    resetSection.hidden = !shown.some(entry => entry.kind !== 'action');
    resetSection.textContent = 'Reset ' + section + ' to defaults';
    draw();
    if (focused && !shown.includes(focused)) {
      // The press that hid the row was meant for it, not for the one that is selected now.
      if (focused.section === section) { replaced = true; queueMicrotask(() => { replaced = false; }); }
      select(current());
    }
    else if (focusedTab) nav.get(section)?.focus();
    updateFade(list);
  }
  let replaced = false;
  function select(entry: SettingsEntry | undefined) {
    if (!entry) { closeButton.focus(); return; }
    const control = controls.get(entry);
    selected.set(section, entry);
    held = 0;
    draw();
    control?.focus();
    if (control) keepInView(list, control.row);
  }
  function openSection(name: SettingsSection, where: 'tab' | 'row') {
    section = name;
    refresh();
    list.scrollTop = 0;
    if (where === 'row') select(current());
    else { nav.get(name)?.focus(); updateFade(list); }
  }
  function reset(entry: SettingsEntry) {
    if (entry.kind === 'toggle') entry.set(entry.defaultValue);
    else if (entry.kind !== 'action') entry.set(entry.defaultValue);
  }
  /** Previous or next choice, slider down or up, switch off or on. */
  function change(entry: SettingsEntry, by: 1 | -1, repeat: boolean) {
    held = repeat ? held + 1 : 0;
    if (entry.kind === 'toggle') {
      if (entry.get() !== by > 0) entry.set(by > 0);
    } else if (entry.kind === 'choice') {
      const n = entry.options.length;
      const next = entry.options.findIndex(option => option.value === entry.get()) + by;
      // Only one choice is in view, so a new press goes round; holding stops at the end.
      if (repeat && (next < 0 || next >= n)) return;
      entry.set(entry.options[(next + n) % n].value);
    } else if (entry.kind === 'slider') {
      const step = entry.step ?? 1;
      const fast = held > 8 && (entry.max - entry.min) / step > 50 ? 5 : 1;
      entry.set(Math.min(entry.max, Math.max(entry.min, entry.get() + by * step * fast)));
    } else return;
    refresh();
    controls.get(entry)?.focus();
  }
  /** Left and right change a value; the main button turns a switch over or opens something (#905). */
  function activate(entry: SettingsEntry) {
    if (entry.kind === 'toggle') change(entry, entry.get() ? -1 : 1, false);
    else if (entry.kind === 'action') controls.get(entry)?.target.click();
  }

  for (const name of sections) {
    const tab = button('',name);
    tab.setAttribute('role','tab');
    tab.addEventListener('click', () => openSection(name,'tab'));
    nav.set(name,tab);
    tabs.appendChild(tab);
  }
  const headings: Array<{ node: HTMLElement; section: SettingsSection; group: string }> = [];
  for (const entry of entries) {
    const last = headings.length ? headings[headings.length - 1] : undefined;
    if (entry.group && (last?.section !== entry.section || last.group !== entry.group)) {
      const node = element('div','settings-group',entry.group);
      list.appendChild(node);
      headings.push({node, section: entry.section, group: entry.group});
    }
    const row = element('div','gp-row settings-row ' + entry.kind);
    const label = element('span','gp-label');
    let target: HTMLElement;
    let value: HTMLElement | null = null;
    let update = () => {};
    if (entry.kind === 'action') {
      const item = button('','');
      item.appendChild(label);
      if (entry.getValue) {
        const count = element('span','gp-soft');
        item.appendChild(count);
        const getValue = entry.getValue;
        update = () => { count.textContent = getValue(); };
      }
      item.addEventListener('click', () => { entry.run(item); update(); });
      row.appendChild(item);
      target = item;
    } else {
      value = element('span','settings-value');
      if (entry.kind === 'toggle') {
        const toggle = button('settings-switch','');
        toggle.setAttribute('role','switch');
        const off = element('span','off','Off'), on = element('span','on','On');
        toggle.append(off,on);
        toggle.addEventListener('click', event => {
          // A pointer means the one it is on; a key turns it over.
          const to = event.target === on ? true : event.target === off ? false : !entry.get();
          if (to !== entry.get()) entry.set(to);
          refresh();
        });
        update = () => toggle.setAttribute('aria-checked',String(entry.get()));
        target = toggle;
      } else if (entry.kind === 'slider') {
        const slider = element('input','');
        slider.type = 'range';
        slider.min = String(entry.min); slider.max = String(entry.max); slider.step = String(entry.step ?? 1);
        const amount = element('span','amount');
        slider.addEventListener('input', () => { entry.set(Number(slider.value)); refresh(); });
        update = () => {
          const n = entry.get();
          amount.textContent = n + (entry.unit ?? '');
          slider.value = String(n);
          slider.style.setProperty('--position', 100 * (n - entry.min) / (entry.max-entry.min) + '%');
        };
        target = slider;
        value.append(slider,amount);
      } else {
        const choice = element('div','settings-choice' + (isLong(entry) ? ' long' : ''));
        choice.setAttribute('role','group');
        const options = entry.options.map(option => {
          const item = button('',option.label);
          item.addEventListener('click', event => {
            // With a controller, and in a long list, only the chosen option is in view: a pointer on it asks for the next one.
            if (event.detail > 0 && (padInput() || isLong(entry)) && option.value === entry.get()) { change(entry, 1, false); return; }
            entry.set(option.value);
            refresh();
          });
          choice.appendChild(item);
          return item;
        });
        update = () => entry.options.forEach((option,i) => {
          const chosen = option.value === entry.get();
          options[i].setAttribute('aria-pressed',String(chosen));
          options[i].tabIndex = chosen ? 0 : -1;
        });
        target = choice;
      }
      if (!target.parentElement) value.appendChild(target);
      row.append(label,value);
    }
    list.appendChild(row);
    // Before the control acts: Safari does not focus a button that is clicked.
    row.addEventListener('click', () => {
      if (entry === current()) return;
      selected.set(section, entry);
      draw();
    }, true);
    row.addEventListener('click', event => {
      if (target.contains(event.target as Node)) return;
      if (entry.kind === 'action') target.click(); else controls.get(entry)?.focus();
    });
    controls.set(entry,{
      row, value, target,
      focus() {
        (target.querySelector<HTMLElement>('[aria-pressed=true]') ?? target).focus({preventScroll:true});
      },
      sync() {
        const text = namedText(entry.getLabel?.() ?? entry.label, name());
        label.textContent = text;
        if (entry.kind !== 'action') target.setAttribute('aria-label',text);
        update();
      },
    });
  }
  const resetSection = button('gp-button gp-touch settings-reset','');
  resetSection.addEventListener('click', () => { active().forEach(reset); refresh(); });
  list.append(element('div','settings-end'), resetSection);

  function close() {
    el.classList.remove('open');
    if (previousFocus?.isConnected && !previousFocus.closest('.game-menu-pane:not(.open)') && previousFocus.getClientRects().length) previousFocus.focus();
    else document.querySelector<HTMLElement>('.game-menu-btn')?.focus();
  }
  /** One command from the controller, the TV remote or a keyboard. False when it means nothing here. */
  function navigate(input: PadInput, repeat: boolean, keys: boolean): boolean {
    byFinger = false;
    if (replaced && input !== 'back') return true;
    const onTab = tabs.contains(document.activeElement);
    const entry = current();
    const stepSection = (by: number) => {
      const next = sectionsShown[(sectionsShown.indexOf(section) + by + sectionsShown.length) % sectionsShown.length];
      if (next) openSection(next, onTab ? 'tab' : 'row');
    };
    switch (input) {
      case 'back': close(); break;
      case 'l1': stepSection(-1); break;
      case 'r1': stepSection(1); break;
      case 'up': case 'down': {
        const by = input === 'up' ? -1 : 1;
        if (onTab) { if (by > 0) select(entry); break; }
        const rows = active();
        const at = (entry ? rows.indexOf(entry) : 0) + by;
        // Without shoulder buttons (arrow keys, a partly calibrated pad) going up from the first setting reaches the tabs.
        if (at < 0 && (keys || !padHas('l1') && !padHas('r1'))) { if (!repeat) nav.get(section)?.focus(); }
        else if (rows[at]) select(rows[at]);
        else if (!repeat) select(rows[at < 0 ? rows.length - 1 : 0]);
        break;
      }
      case 'left': case 'right': case 'l2': case 'r2': {
        const by = input === 'left' || input === 'l2' ? -1 : 1;
        if (onTab && (input === 'left' || input === 'right')) stepSection(by);
        else if (entry) change(entry, by, repeat);
        break;
      }
      case 'activate':
        if (onTab) select(entry); else if (entry && !repeat) activate(entry);
        break;
      case 'triangle':
        if (entry) { reset(entry); refresh(); controls.get(entry)?.focus(); }
        break;
      default: return false;
    }
    return true;
  }
  el.addEventListener('pad-input', event => {
    const {input, repeat, keys} = (event as CustomEvent<PadInputDetail>).detail;
    if (navigate(input, repeat, keys === true)) event.preventDefault();
  });
  el.addEventListener('focusin', () => {
    // Tab, a mouse or a finger moved to another row.
    const entry = focusedEntry();
    if (!entry || entry === current()) return;
    selected.set(section, entry);
    draw();
  });
  // A mouse pointing at a row explains it without having to click it first. Only a real move
  // counts: a row that scrolls under a resting pointer also reports one, without movement.
  list.addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse' || !(event.movementX || event.movementY)) return;
    const row = (event.target as Element).closest('.settings-row');
    explain(entries.find(item => controls.get(item)?.row === row) ?? current());
  });
  list.addEventListener('pointerleave', () => explain(current()));
  el.addEventListener('click', event => {
    if (event.target === el) { close(); return; }
    // A click on empty panel can move focus to body, outside the modal.
    const entry = current();
    if (isOpen() && document.activeElement === document.body && entry) controls.get(entry)?.focus();
  });
  const commands: Record<string,PadInput> = {ArrowUp:'up',ArrowDown:'down',ArrowLeft:'left',ArrowRight:'right',Enter:'activate',Escape:'back'};
  el.addEventListener('keydown', event => {
    if (event.key === 'Tab') return;
    const input = commands[event.key];
    // Enter on the close or reset button is that button's own.
    const own = input === 'activate' && (document.activeElement === closeButton || document.activeElement === resetSection);
    if (!input || own || event.defaultPrevented) {
      // Preserve native button and browser shortcuts while keeping held game keys out of the world.
      event.stopPropagation();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    navigate(input, event.repeat, true);
  });
  closeButton.addEventListener('click',close);
  const stopPad = onPadChange(() => { if (isOpen()) refresh(); });
  const stopFade = watchFade(list, () => { if (byFinger) explain(current()); });
  refresh();
  return {el, refresh: () => { if (isOpen()) refresh(); }, close, open() {
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    selected.clear();
    byFinger = false;
    el.classList.add('open');
    refresh();
    openSection(sectionsShown[0] ?? section,'row');
  }, destroy() { stopPad(); stopFade(); el.remove(); }};
}
