import './bodyRow.css';
import { phoneChatOpen, PHONE_CHAT_EVENT, isUprightPhone } from './ui/phoneScreen';
import { createBagCell, type ContainerPaneOptions } from './containerPane';
import type { OpenContainer } from './containers';
import { paneSlot } from './openPanes';

export interface BodyRowHandle {
  readonly el: HTMLElement;
  /** `names`: what stands above each, by the number of its window. */
  update(bodies: readonly OpenContainer[], names: ReadonlyMap<number, string>): void;
  destroy(): void;
}

/** "Tap to take", beside the name. */
const TAP_PX = 84;
/** The click of a tap comes this soon after the finger is lifted, or not at all. */
const CLICK_MS = 100;

/**
 * The open bodies on a phone (#969), for a finger: one low row between the thumbs, side by side in the order they were opened.
 * A bag in a body takes the place of that body. More than fits is a swipe away. The controller has a row of its own (gamepad/lootRow.ts).
 */
export function createBodyRow(parent: HTMLElement, opts: ContainerPaneOptions): BodyRowHandle {
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, into: HTMLElement, text = ''): HTMLElementTagNameMap[K] => {
    const created = into.appendChild(document.createElement(tag));
    created.className = className;
    created.textContent = text;
    return created;
  };
  const button = (className: string, into: HTMLElement, text: string, name: string, onTap: () => void): void => {
    const created = make('button', className, into, text);
    created.type = 'button';
    created.setAttribute('aria-label', name);
    created.addEventListener('click', onTap);
  };
  const el = make('section', 'body-row', parent);
  el.hidden = true;
  el.setAttribute('aria-label', 'Loot');
  el.addEventListener('contextmenu', event => event.preventDefault());
  const scroller = make('div', 'bodies', el), hint = make('div', 'hint', el);

  let bodies: readonly OpenContainer[] = [], names: ReadonlyMap<number, string> = new Map(), order: number[] = [];
  const closeAll = (): void => { for (const { id } of [...bodies]) opts.onClose?.(id); };
  button('close', el, '✕', 'Close', closeAll);
  const slot = paneSlot(closeAll);

  /** Says what a tap does, or how far one can swipe. The name gets the room beside it. */
  const measure = (): void => {
    const room = scroller.clientWidth, cells = [...scroller.querySelectorAll('.cell')];
    const nameRoom = (hintWidth: number): void => { el.style.setProperty('--name', room - hintWidth + 'px'); };
    hint.style.maxWidth = '';
    hint.replaceChildren();
    if (scroller.scrollWidth > room + 1) {
      const end = scroller.getBoundingClientRect().right + 1, seen = cells.filter(cell => cell.getBoundingClientRect().right <= end).length;
      hint.textContent = `${scroller.scrollLeft > 1 ? '‹ ' : ''}${seen} of ${cells.length}${seen < cells.length ? ' ›' : ''}`;
      nameRoom(hint.offsetWidth);
      return;
    }
    nameRoom(TAP_PX);
    if (bodies.length !== 1 || !cells.length) return;
    make('span', '', hint, 'Tap to take');
    make('span', '', hint, ', hold for more');
    hint.style.maxWidth = room - scroller.querySelector<HTMLElement>('.name')!.offsetWidth + 'px';
  };
  const stopMouse: (() => void)[] = [];
  const drawBody = (body: OpenContainer): HTMLElement => {
    const box = document.createElement('div');
    box.className = 'window';
    box.dataset.containerId = String(body.id);
    if (body.hasParent) button('up', box, '‹', 'Up', () => opts.onUp?.(body.id));
    const inside = make('div', 'inside', box);
    make('div', 'name', inside, names.get(body.id) ?? body.name);
    const things = make('div', 'things', inside);
    if (body.items.length) things.append(...body.items.map((_, at) => createBagCell(body, at, opts, stopMouse)));
    else make('span', 'empty', things, 'Empty');
    return box;
  };
  let late = false;
  const draw = (): void => {
    late = false;
    const before = order, left = scroller.scrollLeft;
    const open = bodies.map(({ id }) => id);
    order = [...before.filter(id => open.includes(id)), ...open.filter(id => !before.includes(id))];
    for (const stop of stopMouse.splice(0)) stop();
    scroller.replaceChildren(...order.map(id => drawBody(bodies.find(body => body.id === id)!)));
    el.hidden = !open.length;
    document.documentElement.classList.toggle('body-open', open.length > 0);
    slot.set(open.length > 0);
    // Everything stays where the finger left it, but a body that was just opened comes into view.
    const last = scroller.lastElementChild as HTMLElement | null;
    scroller.scrollLeft = before.length && !before.includes(order[order.length - 1]) && last ? last.offsetLeft : left;
    measure();
  };

  // An answer that comes while a finger is down is drawn when its tap is over: drawn at once, that tap would be lost.
  // Only fingers that came down on the row count, not the thumb on the joystick.
  const fingers = new Set<number>();
  let down = false, timer: ReturnType<typeof setTimeout> | undefined;
  const tapOver = (): void => {
    if (fingers.size) return;
    clearTimeout(timer);
    down = false;
    if (late) draw();
  };
  const lifted = (event: Event): void => {
    if (!fingers.delete((event as PointerEvent).pointerId) || fingers.size) return;
    clearTimeout(timer);
    timer = setTimeout(tapOver, CLICK_MS);
  };
  el.addEventListener('pointerdown', event => { clearTimeout(timer); fingers.add(event.pointerId); down = true; });
  el.addEventListener('click', tapOver);
  scroller.addEventListener('scroll', measure);
  const placed = (): void => {
    el.classList.toggle('beside-chat', phoneChatOpen() && !isUprightPhone());
    if (!el.hidden) measure();
  };
  placed();
  const heard: [string, (event: Event) => void][] = [['pointerup', lifted], ['pointercancel', lifted], ['resize', placed], [PHONE_CHAT_EVENT, placed]];
  for (const [type, listener] of heard) window.addEventListener(type, listener, true);

  return {
    el,
    update: (next, called) => {
      bodies = next;
      names = called;
      if (down) late = true; else draw();
    },
    destroy: () => {
      clearTimeout(timer);
      for (const [type, listener] of heard) window.removeEventListener(type, listener, true);
      for (const stop of stopMouse) stop();
      slot.set(false);
      document.documentElement.classList.remove('body-open');
      el.remove();
    },
  };
}
