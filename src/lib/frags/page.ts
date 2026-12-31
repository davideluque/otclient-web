import type { GameWorld } from '../GameWorld';
import { openListWindow } from '../listWindow';
import type { OutputPacket } from '../net/common/OutputPacket';
import { skullPicture } from '../render/skull';
import type { PanelButtonName } from '../ui/gamePanel';
import { countFrags, duration, type Frags, type FragsProtocol } from './state';
import './page.css';

function add<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, text = '', cls = '') {
  const el = parent.appendChild(document.createElement(tag));
  el.className = cls;
  el.textContent = text;
  return el;
}

function draw(list: HTMLElement, answer: Frags, elapsed: number) {
  const { skull, seconds, rows, target, kills } = countFrags(answer, elapsed);
  const top = list.scrollTop;
  list.replaceChildren();
  const head = add(list, 'div', (skull ?? 'No') + ' skull', 'skull');
  if (skull) head.prepend(skullPicture(skull));
  if ((skull === 'Red' || skull === 'Black') && seconds) head.append(' · ' + duration(seconds) + ' left');

  for (const { title, count, limit, next, left } of rows) {
    const row = add(list, 'div', '', 'period');
    const line = add(row, 'div', title, 'total');
    add(line, 'strong', count + ' of ' + limit);
    const bar = add(row, 'div', '', 'bar');
    const ratio = Math.min(1, count / limit);
    const fill = add(bar, 'div', '', ratio >= .8 ? 'danger' : ratio >= .5 ? 'gold' : '');
    fill.style.width = ratio * 100 + '%';
    const words = [];
    if (!left) words.push('You have reached the limit for the ' + (target ?? 'black') + ' skull');
    else if (target) words.push(left + (left === 1 ? ' kill' : ' kills') + ' left until the ' + target + ' skull');
    if (next) words.push((words.length ? 'the' : 'The') + ' oldest one stops counting in ' + duration(next, Math.ceil));
    if (words.length) add(row, 'div', words.join(' · '), 'gp-soft');
  }

  if (!kills.length) add(list, 'div', 'No unjustified kills in the last 30 days.', 'gp-empty');
  else {
    add(list, 'h3', 'Unjustified kills');
    for (const kill of kills) {
      const row = add(list, 'div', '', 'kill');
      add(row, 'strong', kill.name);
      add(row, 'span', duration(kill.ago) + ' ago', 'gp-soft');
      add(row, 'span', 'counts for ' + kill.counts, 'gp-soft counts');
    }
  }
  list.scrollTop = top;
}

export function createFrags(wire: FragsProtocol, send: (packet: OutputPacket) => void) {
  let offered = false;
  let answer: ((reply: Frags | 'later') => void) | undefined;
  let close: (() => void) | undefined;

  function open(world: GameWorld, buttonName: () => PanelButtonName | null) {
    if (!offered || close) return;
    let timer: ReturnType<typeof setTimeout>;
    let status: 'loading' | 'later' | 'retry' | 'ready' = 'loading';
    let list: HTMLElement;
    const dialog = openListWindow({
      title: 'Frags', backLabel: 'Close', back: () => close?.(),
      write: el => { list = el; },
      hints: () => status === 'retry' ? [[['cross'], 'Try again']] : status === 'ready' ? [[['rstick'], 'Scroll']] : [],
      input(input, repeat) {
        if (input !== 'activate') return false;
        if (status === 'retry' && !repeat) ask();
        return true;
      },
    }, buttonName);
    dialog.el.classList.add('frags');

    function notice(message: 'loading' | 'later' | 'retry') {
      status = message;
      list.replaceChildren();
      const box = add(list, 'div', { loading: 'Loading…', later: 'Try again in a moment.', retry: 'No answer came.' }[status], 'gp-empty');
      if (status !== 'loading') {
        const button = add(box, 'button', 'Try again', 'gp-button');
        button.disabled = status === 'later';
        button.onclick = ask;
      }
      dialog.drawHints();
    }
    function ask() {
      clearTimeout(timer);
      notice('loading');
      dialog.el.focus({ preventScroll: true });
      timer = setTimeout(() => notice('retry'), 8000);
      send(wire.build());
    }
    answer = reply => {
      if (status !== 'loading') return;
      clearTimeout(timer);
      if (reply === 'later') {
        notice('later');
        timer = setTimeout(() => notice('retry'), 10000);
        return;
      }
      status = 'ready';
      dialog.drawHints();
      const received = Date.now();
      const refresh = () => {
        draw(list, reply, Math.floor((Date.now() - received) / 1000));
        timer = setTimeout(refresh, 30000);
      };
      refresh();
    };
    let skull = world.getCreature(world.playerCreatureId)?.skull;
    world.onSelfSkull = next => {
      if (next === skull) return;
      skull = next;
      ask();
    };
    close = () => {
      clearTimeout(timer);
      world.onSelfSkull = null;
      answer = close = undefined;
      dialog.destroy();
    };
    ask();
  }

  return {
    get offered() { return offered; },
    open,
    receive(text: string) {
      const reply = wire.parse(text);
      if (reply === 'offer') offered = true;
      else if (reply) answer?.(reply);
    },
    destroy() { close?.(); offered = false; },
  };
}

export type FragsHandle = ReturnType<typeof createFrags>;
