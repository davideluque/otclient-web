import { openListWindow } from '../listWindow';
import { padInput, type Hint, type PadInput, type PanelButtonName } from '../ui/gamePanel';
import type { Discover, Point } from './state';
import { showPopup } from '../ui/popup';
import './page.css';

const language = 'otclient.discover.language';
const kinds = new Map([
  ['book', ['Book', 'Libro']], ['letter', ['Letter', 'Carta']], ['sign', ['Sign', 'Letrero']],
  ['place', ['Place', 'Lugar']], ['locked', ['Locked', 'Cerrado']], ['npc', ['Person', 'Persona']], ['quest', ['Quest', 'Misión']],
]);

function add<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, text = '', cls = '') {
  const el = parent.appendChild(document.createElement(tag));
  el.className = cls;
  el.textContent = text;
  return el;
}

/** The language chosen on this device. */
export function inSpanish(): boolean {
  try { return localStorage.getItem(language) === 'es'; } catch { return false; }
}

/** One quiet line; the story waits in the page. */
export function tellFound(point: Point, spanish: boolean): void {
  showPopup(spanish ? 'Su historia te espera en Descubrir.' : 'Its story is waiting in Discover.',
    { title: (spanish ? 'Has encontrado: ' : 'You found: ') + point.title, ms: 6000 });
}

const LANGUAGES = '';

export function openDiscover(state: Discover, buttonName: () => PanelButtonName | null = () => null) {
  if (!state.offered) return;
  /** What a pad, a remote or the arrow keys go through: the languages, then every place. */
  let stops: { id: string; el: HTMLElement }[] = [], at: string | undefined, whole = false;
  /** The list comes back at the player's place, and so does the keyboard. */
  let stay = false, focus: string | undefined;
  const both = () => state.langs.includes('en') && state.langs.includes('es');
  const t = (en: string, translated: string) => state.spanish ? translated : en;

  function speak(spanish: boolean) {
    if (state.busy) return;
    try { localStorage.setItem(language, spanish ? 'es' : 'en'); } catch { /* Session only. */ }
    state.load(spanish);
  }
  function press() {
    const point = at === undefined ? undefined : state.points.get(at);
    if (state.status === 'retry' && (whole || state.active === at)) state.retry();
    else if (whole) return;
    else if (at === LANGUAGES) speak(!state.spanish);
    else if (point) state.hint(point.id, point.level === 1 ? 2 : 3);
  }
  function mark() {
    if (!stops.some(stop => stop.id === at)) at = (stops.find(stop => stop.id !== LANGUAGES) ?? stops[0])?.id;
    for (const stop of stops) { stop.el.dataset.stop = stop.id; stop.el.classList.toggle('marked', stop.id === at); }
    dialog.drawHints();
  }
  function step(by: 1 | -1) {
    const from = stops.findIndex(stop => stop.id === at);
    if (from < 0) return;
    stay = true;
    focus = undefined;
    el.focus({ preventScroll: true }); // From here on Enter presses the mark, not the button that had the focus.
    // A story longer than the window is read to its end first.
    const window = list.getBoundingClientRect(), row = stops[from].el.getBoundingClientRect();
    const beyond = by > 0 ? row.bottom - window.bottom : window.top - row.top;
    if (beyond > 4) { list.scrollTop += by * Math.min(beyond + 20, list.clientHeight * .7); return; }
    const next = stops[from + by];
    if (!next) { if (by < 0) list.scrollTop = 0; return; }
    at = next.id;
    mark();
    const town = next.el.previousElementSibling;
    if (at === LANGUAGES) list.scrollTop = 0;
    else {
      if (town?.tagName === 'H3') town.scrollIntoView({ block: 'nearest' });
      next.el.scrollIntoView({ block: next.el.offsetHeight < list.clientHeight ? 'nearest' : by > 0 ? 'start' : 'end' });
    }
  }
  function input(input: PadInput, repeat: boolean): boolean {
    dialog.el.classList.add('aimed');
    switch (input) {
      case 'up': case 'down': step(input === 'down' ? 1 : -1); return true;
      case 'left': case 'right': if (at === LANGUAGES && !whole && state.spanish === (input === 'left')) speak(!state.spanish); return true;
      case 'square': if (!repeat && both()) speak(!state.spanish); return true;
      case 'activate': if (!repeat) press(); return true;
      default: return false;
    }
  }
  function hints(): readonly Hint[] {
    const other = state.spanish ? 'English' : 'Español', point = at === undefined ? undefined : state.points.get(at);
    const does = state.status === 'retry' && (whole || state.active === at) ? t('Try again', 'Reintentar')
      : whole ? '' : at === LANGUAGES ? other : !point ? '' : point.level === 1 ? t('Hint', 'Pista')
        : !point.been ? '' : state.active === at ? t('Hide', 'Ocultar') : t('Read', 'Leer');
    return [...does ? [[['cross'], does] as const] : [], ...both() && at !== LANGUAGES ? [[['square'], other] as const] : []];
  }

  state.load(inSpanish());
  const content = { title: 'Discover', back: close, backLabel: 'Close', write: () => {}, input, hints };
  const dialog = openListWindow(content, buttonName);
  const el = dialog.el, list = el.querySelector<HTMLElement>('.gp-list')!;
  el.classList.add('discover');
  function close() {
    state.changed = undefined;
    dialog.destroy();
  }

  function draw() {
    if (!state.offered) return close();
    const es = state.spanish;
    // The pressed button goes away with the old list. Without this the next arrow key would walk.
    const held = document.activeElement, before = whole;
    if (list.contains(held)) focus = held!.closest<HTMLElement>('[data-stop]')?.dataset.stop;
    const focused = list.contains(held);
    whole = state.active === undefined && state.status !== 'ready';
    stops = [];
    el.lang = es ? 'es' : 'en';
    const title = t('Discover', 'Descubrir');
    el.querySelector('.gp-title')!.textContent = title;
    el.setAttribute('aria-label', title);
    content.backLabel = t('Close', 'Cerrar');
    el.querySelector('.gp-close')!.setAttribute('aria-label', content.backLabel);
    // Before the list is emptied: taking the focus measures the page, and an empty list forgets where it stood.
    if (focused) el.focus({ preventScroll: true });
    list.textContent = '';
    const { status, active, story } = state;
    function message(parent: HTMLElement) {
      if (status === 'ready') return;
      const text = {
        loading: t('Loading…', 'Cargando…'), 'go-there': t('Go there to read the story.', 'Ve allí para leer la historia.'),
        later: t('Try again in a moment.', 'Inténtalo de nuevo en un momento.'),
        retry: '', unknown: t('Place not found.', 'Lugar no encontrado.'),
      }[status];
      if (text) add(parent, 'div', text, 'notice');
      if (status === 'later' || status === 'retry') {
        const retry = add(parent, 'button', t('Try again', 'Reintentar'), 'gp-button');
        retry.disabled = status === 'later';
        retry.onclick = () => state.retry();
      }
    }
    if (whole) {
      list.scrollTop = 0;
      message(list);
      return dialog.drawHints();
    }
    const top = add(list, 'div', '', 'summary');
    const towns = new Map<string, Point[]>();
    let visited = 0;
    for (const point of state.points.values()) {
      if (!towns.has(point.town)) towns.set(point.town, []);
      towns.get(point.town)!.push(point);
      if (point.been) visited++;
    }
    add(top, 'span', visited + t(' of ', ' de ') + state.points.size + t(' visited', ' visitados'));
    if (both()) {
      stops.push({ id: LANGUAGES, el: top });
      const pair = add(top, 'div');
      for (const name of ['English', 'Español']) {
        const button = add(pair, 'button', name);
        const next = name === 'Español';
        button.setAttribute('aria-pressed', String(es === next));
        button.disabled = state.busy;
        button.onclick = () => { stay = false; speak(next); };
      }
    }
    for (const [town, points] of towns) {
      add(list, 'h3', town);
      for (const p of points) {
        const row = add(list, 'div', '', 'place'), selected = p.id === active;
        stops.push({ id: p.id, el: row });
        const main = add(row, 'button', '', 'hook');
        main.disabled = state.busy;
        main.onclick = () => { at = p.id; stay = true; state.hint(p.id, 3); };
        if (p.been) {
          main.setAttribute('aria-expanded', String(selected));
          add(main, 'strong', p.title);
        }
        add(main, 'span', p.level === 1 ? t('Something is here', 'Hay algo aquí') : p.nudge);
        const kind = kinds.get(p.kind)?.[Number(es)] ?? t('Something', 'Algo');
        add(main, 'small', [kind, p.been && t('Visited', 'Visitado'), p.played && t('played here', 'ya jugada aquí')].filter(Boolean).join(' · '));
        for (const warning of p.warnings ?? []) add(main, 'small', warning);
        if (p.alone) add(main, 'small', {
          yes: t('You can go alone.', 'Puedes ir a solas.'), maybe: t('You may be able to go alone.', 'Quizá puedas ir a solas.'),
          no: t('You need company.', 'Necesitas compañía.'),
        }[p.alone]);
        if (p.level === 1) {
          const hint = add(row, 'button', t('Give me a hint', 'Dame una pista'), 'gp-button');
          hint.disabled = state.busy;
          hint.onclick = () => { at = p.id; stay = true; state.hint(p.id, 2); };
        }
        if (selected) {
          if (story !== undefined) add(row, 'div', story, 'story');
          message(row);
          row.scrollIntoView({ block: row.offsetHeight > list.clientHeight ? 'start' : 'nearest' });
        }
      }
    }
    mark();
    if (focus !== undefined && !state.busy) {
      const stop = stops.find(stop => stop.id === focus)?.el;
      stop?.querySelector<HTMLElement>(focus === LANGUAGES ? '[aria-pressed=true]' : 'button')?.focus({ preventScroll: true });
      focus = undefined;
    }
    if (before && (stay || padInput())) stops.find(stop => stop.id === at)?.el.scrollIntoView({ block: 'nearest' });
  }
  state.changed = draw;
  draw();
}
