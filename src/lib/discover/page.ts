import { npcTextNodes, plainNpcText } from '../chat/npcKeywords';
import { openListWindow } from '../listWindow';
import { padInput, type Hint, type PadInput, type PanelButtonName } from '../ui/gamePanel';
import type { Discover, Point } from './state';
import { showPopup } from '../ui/popup';
import { picture } from './pictures';
import './page.css';

const language = 'otclient.discover.language';
type Picture = Parameters<typeof picture>[0];
const something = ['Something', 'Algo', 'something'] as const;
const kinds = new Map<string, readonly [string, string, Picture]>([
  ['book', ['Book', 'Libro', 'book']], ['letter', ['Letter', 'Carta', 'letter']], ['sign', ['Sign', 'Letrero', 'sign']],
  ['place', ['Place', 'Lugar', 'place']], ['locked', ['Locked', 'Cerrado', 'locked']], ['npc', ['Person', 'Persona', 'person']],
  ['quest', ['Quest', 'Misión', 'quest']],
]);
/** What a warning is about, in the server's word, and its picture. */
const warningPictures = new Map<string, Picture | undefined>([
  ['danger', 'deadly'], ['key', 'key'], ['tool', 'tool'], ['pick', 'tool'], ['level', 'level'], ['quest', 'first'],
  ['group', 'company'], ['unknown', undefined], ['once', 'once'], ['unplayed', 'unplayed'],
]);

function add<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, text = '', cls = '') {
  const el = parent.appendChild(document.createElement(tag));
  el.className = cls;
  el.append(...npcTextNodes(text)); // The words an NPC reacts to stand out, as in the chat.
  return el;
}

/** The language chosen on this device. */
export function inSpanish(): boolean {
  try { return localStorage.getItem(language) === 'es'; } catch { return false; }
}

/** One quiet line; the story waits in the page. */
export function tellFound(point: Point, spanish: boolean): void {
  showPopup(spanish ? 'Su historia te espera en Descubrir.' : 'Its story is waiting in Discover.',
    { title: (spanish ? 'Has encontrado: ' : 'You found: ') + plainNpcText(point.title ?? ''), ms: 6000,
      picture: picture((kinds.get(point.kind) ?? something)[2]) });
}

/** Its words always stand beside it. */
function show(parent: HTMLElement, name?: Picture) {
  if (name) parent.prepend(picture(name));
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
        : state.active === at ? t('Hide', 'Ocultar') : point.been ? t('Read', 'Leer') : t('More', 'Más');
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
        retry: t('No answer came.', 'No llegó respuesta.'), unknown: t('Place not found.', 'Lugar no encontrado.'),
      }[status];
      add(parent, 'div', text, 'notice');
      if (status === 'later' || status === 'retry') {
        const retry = add(parent, 'button', t('Try again', 'Reintentar'), 'gp-button');
        retry.disabled = status === 'later';
        retry.onclick = () => state.retry();
      }
    }
    if (whole) {
      list.scrollTop = 0;
      message(add(list, 'div', '', 'whole'));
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
    add(top, 'span', towns.size ? visited + t(' of ', ' de ') + state.points.size + t(' visited', ' visitados') : '');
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
    if (!towns.size) add(list, 'div', t('Nothing to discover here yet.', 'Aún no hay nada que descubrir aquí.'), 'whole notice');
    let open: HTMLElement | undefined;
    for (const [town, points] of towns) {
      add(list, 'h3', town);
      for (const p of points) {
        const row = add(list, 'div', '', p.been ? 'place been' : 'place'), selected = p.id === active;
        stops.push({ id: p.id, el: row });
        const main = add(row, 'button', '', p.level === 1 ? 'hook mystery' : 'hook');
        main.disabled = state.busy;
        main.onclick = () => { at = p.id; stay = true; state.hint(p.id, 3); };
        main.setAttribute('aria-expanded', String(selected));
        const kind = p.level > 1 && kinds.get(p.kind) || something;
        show(main, kind[2]);
        if (p.been) add(main, 'strong', p.title);
        add(main, 'span', p.level === 1 ? t('Something is here', 'Hay algo aquí') : p.nudge, 'nudge');
        const facts = add(main, 'span', '', 'facts');
        const warnings = p.warnings ?? [], marks = p.marks?.length === warnings.length ? p.marks : [];
        if (p.level > 1) add(facts, 'span', t(kind[0], kind[1]));
        if (p.been) show(add(facts, 'span', t('Visited', 'Visitado'), 'seen'), 'visited');
        // Danger always comes first. A server that doesn't name its warnings shows the first one as it is.
        if (marks[0] === 'danger') show(add(facts, 'span', t('Deadly at low level', 'Mortal con nivel bajo'), 'gp-danger'), 'deadly');
        if (p.alone) show(add(facts, 'span', {
          yes: t('No group needed', 'No hace falta grupo'), maybe: t('Could be hard alone', 'Quizá difícil a solas'), no: t('Needs company', 'Requiere compañía'),
        }[p.alone]), ({ yes: 'alone', maybe: 'maybe-alone', no: 'company' } as const)[p.alone]);
        const plain = !!warnings.length && !warningPictures.has(marks[0]);
        if (plain && !selected) add(facts, 'span', warnings[0], 'line');
        const count = warnings.length + Number(!!p.played);
        const opens = [p.been && t('Read the story', 'Leer la historia'),
          count > Number(plain || p.level === 1) && (count === 1 ? t('1 thing to know', '1 cosa que saber') : count + t(' things to know', ' cosas que saber')),
        ].filter(Boolean).join(' · ');
        if (opens) add(main, 'span', opens, 'opens');
        if (p.level === 1) {
          const hint = add(row, 'button', t('Give me a hint', 'Dame una pista'), 'gp-button');
          hint.disabled = state.busy;
          hint.onclick = () => { at = p.id; stay = true; state.hint(p.id, 2); };
        }
        if (selected) {
          if (story !== undefined) add(row, 'div', story, 'story');
          if (p.been) message(row);
          const know = add(row, 'ul', '', marks.length ? 'marks' : '');
          warnings.forEach((warning, i) => show(add(know, 'li', warning), warningPictures.get(marks[i])));
          if (p.played) add(know, 'li', t('Somebody has finished this here.', 'Alguien ya lo ha terminado aquí.'));
          if (!p.been) message(row);
          open = row;
        }
      }
    }
    // Only now: with rows still missing below, the browser puts the old place back afterwards.
    open?.scrollIntoView({ block: open.offsetHeight > list.clientHeight ? 'start' : 'nearest' });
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
