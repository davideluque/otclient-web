import { folds, stripHeight, foldedHeight, type StripChoice } from './chatStrip';

export interface Box { x: number; y: number; width: number; height: number }
export interface DesktopPlan {
  /** One pixel of the columns, the action bar and the chat in a window 900 high. */
  unit: number;
  gap: number;
  /** Pixels of one square of the world. */
  tile: number;
  slot: number;
  world: Box;
  bar: Box;
  chat: Box;
  /** You and your surroundings. */
  right: Box;
  /** What you carry and open; null: the window is too narrow, and all of it stands at the right. */
  left: Box | null;
}

/** Between the twelve squares of the action bar and around them, as in actionBar.css. */
const BAR_SPACE = 96;
const COLUMN = 232, SLOT = 40, COLUMNS_SHOWN = 15, ROWS_SHOWN = 11;

/**
 * Where everything stands for somebody who plays with mouse and keyboard (#1338): a column on each side, between them
 * the world, the action bar and the chat. Nothing overlaps. `size` is the chosen size of the interface.
 */
export function desktopPlan(width: number, height: number, size: number, chat: StripChoice): DesktopPlan {
  const unit = size * Math.min(1.3, Math.max(.9, .55 + height / 2000));
  const gap = height < 800 ? 8 : height < 1300 ? 12 : 16;
  const column = Math.round(COLUMN * unit);
  const both = width - 4 * gap - 2 * column >= 12 * 64;
  const room = width - (both ? 4 : 3) * gap - (both ? 2 : 1) * column;
  const slot = Math.min(Math.round(SLOT * unit), Math.floor((room - BAR_SPACE - 2 * gap) / 12)), bar = slot + 2 * gap;
  const free = (strip: number): number => height - 4 * gap - bar - strip;
  // Pulling at the chat's edge never changes the size of the figures, only how much of the world is seen.
  const usual = free(stripHeight(height, unit));
  const tile = [128, 96].find(step => usual >= 7.5 * step && room >= 13 * step) ?? 64;
  const w = Math.min(room, COLUMNS_SHOWN * tile);
  const h = Math.min(ROWS_SHOWN * tile, free(folds(height, chat) ? foldedHeight(unit) : stripHeight(height, unit, chat.height)));
  // A very wide window has the frame in its middle.
  const start = Math.round((width - w - (both ? 2 : 1) * (column + gap)) / 2);
  const x = start + (both ? column + gap : 0), tall = height - 2 * gap;
  const chatTop = h + bar + 3 * gap;
  return {
    unit, gap, tile, slot,
    world: { x, y: gap, width: w, height: h },
    bar: { x, y: h + 2 * gap, width: w, height: bar },
    chat: { x, y: chatTop, width: w, height: height - gap - chatTop },
    left: both ? { x: start, y: gap, width: column, height: tall } : null,
    right: { x: x + w + gap, y: gap, width: column, height: tall },
  };
}

let current: DesktopPlan | null = null;
/** The arrangement on the screen now; null on a phone, a TV, with a controller and where the world fills the window. */
export const shownPlan = (): DesktopPlan | null => current;

/** For the style sheets (desktop.css). The numbers include where a zoomed page has moved to. */
export function publishPlan(plan: DesktopPlan | null, dx = 0, dy = 0): void {
  current = plan;
  const { style, classList } = document.documentElement;
  classList.toggle('framed', !!plan);
  const set = (name: string, value: number | undefined): void => {
    if (value === undefined) style.removeProperty(name); else style.setProperty(name, value + 'px');
  };
  const box = (name: string, at?: Box | null): void => {
    set(`--${name}-x`, at ? at.x + dx : undefined);
    set(`--${name}-y`, at ? at.y + dy : undefined);
    set(`--${name}-w`, at?.width);
    set(`--${name}-h`, at?.height);
  };
  box('world', plan?.world);
  box('bar', plan?.bar);
  box('chat', plan?.chat);
  box('left', plan?.left);
  box('right', plan?.right);
  set('--side-u', plan?.unit);
  set('--side-gap', plan?.gap);
  set('--bar-slot', plan?.slot);
}
