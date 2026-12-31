import { npcTextNodes, plainNpcText } from '../chat/npcKeywords';
import { openListWindow } from '../listWindow';
import { keyBadge, padHas, padInput, type Hint, type PadInput, type PanelButtonName } from '../ui/gamePanel';
import { pick } from './adventure';
import { groupPlaces, type Discover, type Point } from './state';
import { hidePopup, showPopup } from '../ui/popup';
import { picture } from './pictures';
import './page.css';

const language = 'otclient.discover.language';
type Picture = Parameters<typeof picture>[0];
const something = ['Something', 'Algo', 'something'] as const;
const kinds = new Map<string, readonly [string, string, Picture]>([
  ['book', ['Book', 'Libro', 'book']], ['letter', ['Letter', 'Carta', 'letter']], ['sign', ['Sign', 'Letrero', 'sign']],
  ['place', ['Place', 'Lugar', 'place']], ['locked', ['Locked', 'Cerrado', 'locked']], ['npc', ['Person', 'Persona', 'person']],
  ['quest', ['Quest', 'Quest', 'quest']], ['mission', ['Mission', 'Misión', 'quest']],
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

<<<<<<< HEAD
let free = 0;
const waiting = new Set<ReturnType<typeof setTimeout>>();
/** One quiet line; the story waits in the page. What calls to the next step of a trail stands on its own.
    Where two things are found at one spot, the second waits until the first was read. */
export function tellFound(point: Point, spanish: boolean, call?: string): void {
  const ms = call ? 12000 : 6000, now = performance.now(), start = Math.max(now, free);
  free = start + ms;
  const timer = setTimeout(() => {
    waiting.delete(timer);
    showPopup(spanish ? 'Su historia te espera en Descubrir.' : 'Its story is waiting in Discover.',
      { title: (spanish ? 'Has encontrado: ' : 'You found: ') + plainNpcText(point.title ?? ''), ms, more: call && plainNpcText(call),
        picture: picture((kinds.get(point.kind) ?? something)[2]) });
  }, start - now);
  waiting.add(timer);
}
/** Out of the game, or in the page, which tells it all. */
export function forgetFound(): void {
  waiting.forEach(clearTimeout);
  waiting.clear();
  free = 0;
=======
/** One quiet line; the story waits in the page. What calls to the next step of a trail stands on its own. */
export function tellFound(point: Point, spanish: boolean, call?: string): void {
  showPopup(spanish ? 'Su historia te espera en Descubrir.' : 'Its story is waiting in Discover.',
    { title: (spanish ? 'Has encontrado: ' : 'You found: ') + plainNpcText(point.title ?? ''), ms: call ? 12000 : 6000, more: call && plainNpcText(call),
      picture: picture((kinds.get(point.kind) ?? something)[2]) });
>>>>>>> origin/main
}

/** Its words always stand beside it. */
function show(parent: HTMLElement, name?: Picture) {
  if (name) parent.prepend(picture(name));
}

/** What stands above the places, named so that no place can have the same name. */
const LANGUAGES = '', CITY = ' city', ADVENTURE = ' adventure', FILTER = ' filter', TOWN = ' town ', TRAIL = ' trail ';
const choice = (stop?: string) => stop?.startsWith(TOWN) || stop?.startsWith(TRAIL);
const above = (stop: string) => stop === LANGUAGES || stop.startsWith(' ');
type Place = { x: number; y: number };
const nearest = <T extends Place>(all: Iterable<T>, { x, y }: Place): T | undefined =>
  [...all].sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y))[0];

export function openDiscover(state: Discover, buttonName: () => PanelButtonName | null = () => null, player?: () => Place & { level: number | null }) {
  if (!state.offered) return;
<<<<<<< HEAD
  forgetFound();
=======
>>>>>>> origin/main
  hidePopup(); // What was found stands in here.
  let town: string | undefined, trail: string | undefined, choosing = false, discovered = false;
  /** Its first step finds the trail again when another language gives it another name. */
  let trailStart: string | undefined;
  /** The place picked for somebody who feels adventurous. It stands above all others. */
  let picked: string | undefined, here: string | undefined;
  const current = () => trail ? TRAIL + trail : TOWN + town;
  /** What a pad, a remote or the arrow keys go through: the languages, then every place. */
  let stops: { id: string; el: HTMLElement }[] = [], at: string | undefined, whole = false;
  /** The list comes back at the player's place, and so does the keyboard. */
  let stay = false, focus: string | undefined, shown: string | undefined;
  const both = () => state.langs.includes('en') && state.langs.includes('es');
  const t = (en: string, translated: string) => state.spanish ? translated : en;

  function speak(spanish: boolean) {
    if (state.busy) return;
    try { localStorage.setItem(language, spanish ? 'es' : 'en'); } catch { /* Session only. */ }
    state.load(spanish);
  }
  function choose(on: boolean) {
    if (whole) return;
    choosing = on;
    at = on ? current() : undefined;
    draw();
    list.scrollTop = 0;
    if (on) stops.find(stop => stop.id === at)?.el.scrollIntoView({ block: 'nearest' });
  }
  function adventure() {
    if (state.busy) return;
    const one = pick(state.points.values(), { city: here ?? null, level: player?.().level ?? null, last: picked ?? null, random: Math.random });
    if (!one) return;
    picked = one.id;
    town = one.town;
    discovered = false;
    at = ADVENTURE; // The next press brings something else.
    if (state.active === one.id) draw(); else state.hint(one.id, 3);
    list.scrollTop = 0;
  }
  function go(id: string) {
    picked = undefined;
    trail = id.startsWith(TRAIL) ? id.slice(TRAIL.length) : undefined;
    if (!trail) town = id.slice(TOWN.length);
    discovered = false;
    choose(false);
  }
  function filter(on: boolean) {
    if (whole || choosing || trail) return;
    picked = undefined;
    discovered = on;
    if (at !== FILTER) at = undefined;
    draw();
    list.scrollTop = 0;
  }
  function press() {
    const point = at === undefined ? undefined : state.points.get(at);
    if (state.status === 'retry' && (whole || state.active === at)) state.retry();
    else if (whole) return;
    else if (at === LANGUAGES) speak(!state.spanish);
    else if (at === CITY) choose(!choosing);
    else if (at === ADVENTURE) adventure();
    else if (at === FILTER) filter(!discovered);
    else if (at && choice(at)) go(at);
    else if (point) state.hint(point.id, point.level === 1 ? 2 : 3);
  }
  function mark() {
    if (!stops.some(stop => stop.id === at)) at = (stops.find(stop => !above(stop.id)) ?? stops.find(stop => stop.id === CITY) ?? stops[0])?.id;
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
    if (above(at) && !choice(at)) list.scrollTop = 0;
    else next.el.scrollIntoView({ block: next.el.offsetHeight < list.clientHeight ? 'nearest' : by > 0 ? 'start' : 'end' });
  }
  function input(input: PadInput, repeat: boolean): boolean {
    dialog.el.classList.add('aimed');
    switch (input) {
      case 'up': case 'down': step(input === 'down' ? 1 : -1); return true;
      case 'left': case 'right':
        if (at === LANGUAGES && !whole && state.spanish === (input === 'left')) speak(!state.spanish);
        else if (at === FILTER && discovered === (input === 'left')) filter(!discovered);
        return true;
      case 'l1': case 'r1': if (discovered === (input === 'l1')) filter(!discovered); return true;
      case 'triangle': if (!repeat) choose(!choosing); return true;
      case 'back': if (!choosing) return false; if (!repeat) choose(false); return true;
      case 'square': if (!repeat && both()) speak(!state.spanish); return true;
      case 'activate': if (!repeat) press(); return true;
      default: return false;
    }
  }
  function hints(): readonly Hint[] {
    const other = state.spanish ? 'English' : 'Español', point = at === undefined ? undefined : state.points.get(at);
    const does = state.status === 'retry' && (whole || state.active === at) ? t('Try again', 'Reintentar')
      : whole ? '' : at === LANGUAGES ? other : at === CITY || at === ADVENTURE || choice(at) ? t('Choose', 'Elegir') : at === FILTER ? t('Change', 'Cambiar') : !point ? '' : point.level === 1 ? t('Hint', 'Pista')
        : state.active === at ? t('Hide', 'Ocultar') : point.been ? t('Read', 'Leer') : t('More', 'Más');
    return [...does ? [[['cross'], does] as const] : [], ...!whole && !choosing ? [[['triangle'], t('Cities', 'Ciudades')] as const] : [],
      // On a narrow phone there is no room for it: the languages stand at the top.
      ...both() && at !== LANGUAGES && matchMedia('(min-width:500px)').matches ? [[['square'], other] as const] : []];
  }

  state.load(inSpanish());
  const content = { title: 'Discover', back: close, backLabel: 'Close', write: () => { if (stops.length) draw(); }, input, hints };
  const dialog = openListWindow(content, buttonName);
  const el = dialog.el, list = el.querySelector<HTMLElement>('.gp-list')!;
  el.classList.add('discover');
  function close() {
    state.changed = undefined;
    dialog.destroy();
  }

  /** What the server's answer, or its silence, means. */
  function message(parent: HTMLElement) {
    const { status } = state;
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
  /** One place. Returns its row when it is the open one. */
  function entry(parent: HTMLElement, p: Point): HTMLElement | undefined {
    const { active, story, call } = state, selected = p.id === active;
    const row = add(parent, 'div', '', p.been ? 'place been' : 'place');
    stops.push({ id: p.id, el: row });
    const main = add(row, 'button', '', 'hook');
    main.disabled = state.busy;
    main.onclick = () => { at = p.id; stay = true; state.hint(p.id, 3); };
    main.setAttribute('aria-expanded', String(selected));
    const kind = kinds.get(p.mission ? 'mission' : p.kind) ?? something;
    show(main, kind[2]);
    const step = p.trail && t('Step ', 'Paso ') + p.step + t(' of ', ' de ') + p.steps;
    add(main, 'span', [t(kind[0], kind[1]), trail ? p.town : p.place, step].filter(Boolean).join(' · '), 'kind');
    // The hinting name before the visit, the real one after it. A server without the first has only its hint to show.
    const name = (p.been ? p.title : p.teaser) ?? p.nudge ?? t('Something is here', 'Hay algo aquí');
    add(main, 'strong', name);
    if (p.nudge && p.nudge !== name) add(main, 'span', p.nudge, 'nudge');
    const facts = add(main, 'span', '', 'facts');
    const warnings = p.warnings ?? [], marks = p.marks?.length === warnings.length ? p.marks : [];
    // Danger always comes first. A server that doesn't name its warnings shows the first one as it is.
    if (marks[0] === 'danger') show(add(facts, 'span', t('Deadly at low level', 'Mortal con nivel bajo'), 'gp-danger'), 'deadly');
    if (p.locked && !p.been) show(add(facts, 'span', t('Hard to get in', 'Difícil de entrar')), 'locked');
    if (p.when) show(add(facts, 'span', p.when), 'clock');
    if (p.alone) show(add(facts, 'span', {
      yes: t('No group needed', 'No hace falta grupo'), maybe: t('Could be hard alone', 'Quizá difícil a solas'), no: t('Needs company', 'Requiere compañía'),
    }[p.alone]), ({ yes: 'alone', maybe: 'maybe-alone', no: 'company' } as const)[p.alone]);
    const plain = !!warnings.length && !warningPictures.has(marks[0]);
    if (plain && !selected) add(facts, 'span', warnings[0], 'line');
    if (!facts.childElementCount) facts.remove();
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
    if (!selected) return;
    if (story !== undefined) add(row, 'div', story, 'story');
    if (call) add(row, 'div', call, 'call');
    if (p.been) message(row);
    const know = add(row, 'ul', '', marks.length ? 'marks' : '');
    warnings.forEach((warning, i) => show(add(know, 'li', warning), warningPictures.get(marks[i])));
    if (p.played) add(know, 'li', t('Somebody has finished this here.', 'Alguien ya lo ha terminado aquí.'));
    if (!p.been) message(row);
    return row;
  }

  const found = (steps: Point[]) => steps.filter(p => p.been).length + t(' of ', ' de ') + steps[0].steps + t(' found', ' encontrados');
  function group(name: string) {
    const section = add(list, 'div', '', 'trail');
    section.setAttribute('role', 'group');
    section.setAttribute('aria-label', name);
    return section;
  }

  function option(parent: HTMLElement, id: string, name: string, points: Point[], here = false) {
    // A trail's list holds only the steps that are open.
    const been = points.filter(p => p.been).length, left = (id.startsWith(TRAIL) ? points[0].steps! : points.length) - been;
    const row = add(parent, 'div', '', 'town'), button = add(row, 'button');
    stops.push({ id, el: row });
    if (id === current()) button.setAttribute('aria-current', 'true');
    add(button, 'strong', name);
    if (here) add(button, 'span', t('You are here', 'Estás aquí'), 'here');
    add(button, 'span', left ? left + t(' to discover', ' por descubrir') : t('All discovered', 'Todo descubierto'), left ? 'left' : 'left done');
    if (been && left) add(button, 'span', been + t(' discovered', been === 1 ? ' descubierto' : ' descubiertos'), 'known');
    button.onclick = () => go(id);
  }

  function draw() {
    if (!state.offered) return close();
    const es = state.spanish;
    // The pressed button goes away with the old list. Without this the next arrow key would walk.
    const held = document.activeElement, before = whole;
    if (list.contains(held)) focus = held!.closest<HTMLElement>('[data-stop]')?.dataset.stop;
    const focused = list.contains(held);
    whole = state.active === undefined && state.status !== 'ready';
    // Wait for the complete list before choosing the place just found.
    const latest = whole || state.latest === undefined ? undefined : state.points.get(state.latest);
    if (!whole) state.latest = undefined;
    if (latest) {
      if (choosing || trail !== latest.trail) trail = undefined;
      choosing = false;
      picked = undefined;
      town = latest.town;
      discovered = true;
      at = latest.id;
    }
    // The same story again, with a list that came behind it: it stays where it is being read.
    const read = state.story === shown ? stops.find(stop => stop.id === state.active)?.el.getBoundingClientRect().top : undefined;
    shown = state.story;
    stops = [];
    el.lang = es ? 'es' : 'en';
    const title = t('Discover', 'Descubrir');
    el.querySelector('.gp-title')!.textContent = title;
    el.setAttribute('aria-label', title);
    content.backLabel = choosing ? t('Back', 'Atrás') : t('Close', 'Cerrar');
    el.querySelector('.gp-close')!.setAttribute('aria-label', t('Close', 'Cerrar'));
    // Before the list is emptied: taking the focus measures the page, and an empty list forgets where it stood.
    if (focused) el.focus({ preventScroll: true });
    list.textContent = '';
    if (whole) {
      list.scrollTop = 0;
      message(add(list, 'div', '', 'whole'));
      return dialog.drawHints();
    }
    const { towns, trails, inTown } = groupPlaces(state.points.values());
    if (trail && !trails.has(trail)) trail = state.points.get(trailStart ?? '')?.trail;
    trailStart = trail && trails.get(trail)![0].id;
    const spot = player?.(), middle = state.towns.filter(one => towns.has(one.name));
    here = !spot ? undefined : middle.length ? nearest(middle, spot)!.name : nearest(state.points.values(), spot)?.town;
    if (town === undefined || !towns.has(town)) town = here ?? [...towns.keys()][0];

    const top = add(list, 'div', '', 'summary');
    const languages = () => {
      if (!both()) return;
      const pair = add(top, 'div', '', 'languages');
      stops.push({ id: LANGUAGES, el: pair });
      for (const name of ['English', 'Español']) {
        const button = add(pair, 'button', name);
        const next = name === 'Español';
        button.setAttribute('aria-pressed', String(es === next));
        button.disabled = state.busy;
        button.onclick = () => { stay = false; speak(next); };
      }
    };
    if (town === undefined) {
      languages();
      add(list, 'div', t('Nothing to discover here yet.', 'Aún no hay nada que descubrir aquí.'), 'whole notice');
      mark();
      return;
    }
    const city = add(top, 'div', '', 'city'), name = add(city, 'button', trail ?? town);
    stops.push({ id: CITY, el: city });
    name.setAttribute('aria-expanded', String(choosing));
    const label = trails.size ? t('choose a city or trail', 'elegir una ciudad o ruta') : t('choose another city', 'elegir otra ciudad');
    name.setAttribute('aria-label', (trail ?? town) + ', ' + label);
    name.onclick = () => choose(!choosing);
    if (trail) add(city, 'span', found(trails.get(trail)!), 'found');
    else if (town === here && !choosing) add(city, 'span', t('You are here', 'Estás aquí'));
    languages();

    let open: HTMLElement | undefined;
    if (choosing) {
      const names = [...towns.keys()].sort((a, b) => Number(b === here) - Number(a === here) || a.localeCompare(b));
      for (const one of names) option(list, TOWN + one, one, towns.get(one)!, one === here);
      if (trails.size) {
        const title = t('Trails', 'Rutas'), routes = group(title);
        add(routes, 'h3', title);
        for (const [one, points] of trails) option(routes, TRAIL + one, one, points);
      }
    } else if (trail) {
      const route = group(trail);
      for (const p of trails.get(trail)!) open = entry(route, p) ?? open;
    } else {
      const all = towns.get(town)!, been = all.filter(p => p.been).length;
      const one = picked === undefined ? undefined : state.points.get(picked);
      if ([...state.points.values()].some(p => !p.been)) {
        const row = add(list, 'div', '', 'adventure');
        stops.push({ id: ADVENTURE, el: row });
        const button = add(row, 'button', one ? t('Something else', 'Otra cosa') : t('I feel adventurous', 'Tengo ganas de aventura'), 'gp-button');
        button.disabled = state.busy;
        button.onclick = adventure;
      }
      if (one) {
        const parent = one.trail ? group(one.trail) : add(list, 'div');
        if (one.trail) add(add(parent, 'h3', one.trail), 'span', found(trails.get(one.trail)!));
        open = entry(parent, one);
      }
      const tabs = add(list, 'div', '', 'gp-tabs');
      stops.push({ id: FILTER, el: tabs });
      for (const half of [false, true]) {
        const button = add(tabs, 'button', (half ? t('Discovered', 'Descubierto') : t('To discover', 'Por descubrir')) + ' ');
        add(button, 'span', String(half ? been : all.length - been));
        button.setAttribute('aria-pressed', String(half === discovered));
        button.onclick = () => filter(half);
      }
      const key = buttonName();
      if (key && padHas('l1')) tabs.prepend(keyBadge(key('l1')));
      if (key && padHas('r1')) tabs.append(keyBadge(key('r1')));
      const groups = inTown(town, discovered).map(places => places.filter(p => p !== one)).filter(places => places.length);
      if (!groups.length && !one) {
        const empty = add(list, 'div', '', 'whole notice');
        add(empty, 'div', discovered ? t('Nothing discovered here yet.', 'Aún no has descubierto nada aquí.') : t('You have discovered everything here.', 'Aquí ya lo has descubierto todo.'));
        if (!discovered && towns.size > 1) add(empty, 'button', t('Other cities', 'Otras ciudades'), 'gp-button').onclick = () => choose(true);
      }
      for (const places of groups) {
        const first = places[0];
        let parent = list;
        if (first.trail) {
          parent = group(first.trail);
          const heading = add(parent, 'h3', first.trail);
          add(heading, 'span', found(trails.get(first.trail)!));
        }
        for (const p of places) open = entry(parent, p) ?? open;
      }
    }
    // Only now: with rows still missing below, the browser puts the old place back afterwards.
    if (open && read !== undefined && state.story !== undefined) list.scrollTop += open.getBoundingClientRect().top - read;
    else open?.scrollIntoView({ block: open.offsetHeight > list.clientHeight ? 'start' : 'nearest' });
    mark();
    if (focus !== undefined && !state.busy) {
      const stop = stops.find(stop => stop.id === focus)?.el;
      stop?.querySelector<HTMLElement>(focus === LANGUAGES || focus === FILTER ? '[aria-pressed=true]' : 'button')?.focus({ preventScroll: true });
      focus = undefined;
    }
    if (latest || before && (stay || padInput())) stops.find(stop => stop.id === at)?.el.scrollIntoView({ block: 'nearest' });
  }
  state.changed = draw;
  draw();
}
