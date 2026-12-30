import { openListWindow } from '../listWindow';
import { padInput, padUsed } from '../ui/gamePanel';
import type { Discover, Point } from './state';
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

export function openDiscover(state: Discover) {
  if (!state.offered || padInput() || padUsed()) return;
  let spanish = state.spanish;
  try { spanish = localStorage.getItem(language) === 'es'; } catch { /* Session only. */ }
  state.load(spanish);
  const menu = document.querySelector<HTMLButtonElement>('.game-menu-btn')!;
  const home = menu.parentElement!;
  const dialog = openListWindow({
    title: 'Discover', back: close, backLabel: 'Close',
    write: () => { if (padInput() || padUsed()) close(); },
  });
  const el = dialog.el, list = el.querySelector<HTMLElement>('.gp-list')!;
  el.classList.add('discover');
  // On a phone the card covers the menu button. Keep it reachable beside the title.
  el.querySelector('.gp-head')!.prepend(menu);
  menu.addEventListener('click', close, true);
  function close(event?: Event) {
    event?.stopImmediatePropagation();
    menu.removeEventListener('click', close, true);
    home.prepend(menu);
    state.changed = undefined;
    dialog.destroy();
  }

  function draw() {
    if (!state.offered || padInput() || padUsed()) return close();
    const es = state.spanish, t = (en: string, translated: string) => es ? translated : en;
    el.lang = es ? 'es' : 'en';
    const title = t('Discover', 'Descubrir');
    el.querySelector('.gp-title')!.textContent = title;
    el.setAttribute('aria-label', title);
    el.querySelector('.gp-close')!.setAttribute('aria-label', t('Close', 'Cerrar'));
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
    if (active === undefined && status !== 'ready') {
      list.scrollTop = 0;
      return message(list);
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
    if (state.langs.includes('en') && state.langs.includes('es')) {
      const pair = add(top, 'div');
      for (const name of ['English', 'Español']) {
        const button = add(pair, 'button', name);
        const next = name === 'Español';
        button.setAttribute('aria-pressed', String(es === next));
        button.disabled = state.busy;
        button.onclick = () => {
          try { localStorage.setItem(language, next ? 'es' : 'en'); } catch { /* Session only. */ }
          state.load(next);
        };
      }
    }
    for (const [town, points] of towns) {
      add(list, 'h3', town);
      for (const p of points) {
        const row = add(list, 'div', '', 'place'), selected = p.id === active;
        const main = add(row, 'button', '', 'hook');
        main.disabled = state.busy;
        main.onclick = () => state.hint(p.id, 3);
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
          hint.onclick = () => state.hint(p.id, 2);
        }
        if (selected) {
          if (story !== undefined) add(row, 'div', story, 'story');
          message(row);
          row.scrollIntoView({ block: row.offsetHeight > list.clientHeight ? 'start' : 'nearest' });
        }
      }
    }
  }
  state.changed = draw;
  draw();
}
