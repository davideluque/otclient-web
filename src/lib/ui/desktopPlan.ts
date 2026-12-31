import { deviceSetting } from '../deviceSettings';
import { folds, stripHeight, foldedHeight, type StripChoice } from './chatStrip';

export interface Box { x: number; y: number; width: number; height: number }
export interface DesktopPlan {
  /** One pixel of the columns, the action bar and the chat in a window 900 high. */
  unit: number;
  gap: number;
  /** Pixels of one square of the action bar. */
  slot: number;
  world: Box;
  bar: Box;
  chat: Box;
  /** You and your surroundings. */
  right: Box;
  /** What you carry and open. */
  left: Box;
}

const COLUMN = 232, COLUMNS_SHOWN = 15, ROWS_SHOWN = 11;
/** So much of the world must stay beside the columns; otherwise everything floats over it. */
const LEAST_COLUMNS = 14, LEAST_ROWS = 6;

/**
 * Where everything stands beside the world, for somebody who plays with mouse and keyboard on a wide screen (#1338): a column
 * on each side, between them the world, the action bar and the chat. Nothing overlaps. `size` is the chosen size of the
 * interface, `tile` a square of the world as it is without the columns: they never make the figures smaller.
 * Null: there is no room for them, or no need.
 */
export function desktopPlan(width: number, height: number, size: number, chat: StripChoice, tile: number): DesktopPlan | null {
  const unit = size * Math.min(1.3, Math.max(.9, .55 + height / 2000));
  const gap = height < 800 ? 8 : height < 1300 ? 12 : 16;
  const column = Math.round(COLUMN * unit);
  const room = width - 4 * gap - 2 * column;
  const slot = Math.round(size * Math.min(.58 * tile, 48 * unit / size)), bar = Math.round(1.4 * slot) + 4;
  const free = (strip: number): number => height - 4 * gap - bar - strip;
  // Pulling at the chat's edge only changes how much of the world is seen.
  if (room < LEAST_COLUMNS * tile || free(stripHeight(height, unit)) < LEAST_ROWS * tile) return null;
  const w = Math.min(room, COLUMNS_SHOWN * tile);
  const h = Math.min(ROWS_SHOWN * tile, free(folds(height, chat) ? foldedHeight(unit) : stripHeight(height, unit, chat.height)));
  // A very wide window has the frame in its middle.
  const start = Math.round((width - w) / 2) - column - gap;
  const x = start + column + gap, tall = height - 2 * gap;
  const chatTop = h + bar + 3 * gap;
  return {
    unit, gap, slot,
    world: { x, y: gap, width: w, height: h },
    bar: { x, y: h + 2 * gap, width: w, height: bar },
    chat: { x, y: chatTop, width: w, height: height - gap - chatTop },
    left: { x: start, y: gap, width: column, height: tall },
    right: { x: x + w + gap, y: gap, width: column, height: tall },
  };
}

/** The side panels came or went. */
export const PANELS_EVENT = 'jamera:side-panels';
export const sidePanels = (): boolean => deviceSetting('sidePanels');

let current: DesktopPlan | null = null;
/** The arrangement on the screen now; null where everything floats over the world. */
export const shownPlan = (): DesktopPlan | null => current;

/** For the style sheets (desktop.css). The numbers include where a zoomed page has moved to. */
export function publishPlan(plan: DesktopPlan | null, dx = 0, dy = 0): void {
  current = plan;
  const { style, classList } = document.documentElement;
  classList.toggle('framed', !!plan);
  const set = (name: string, value: number | undefined): void => {
    if (value === undefined) style.removeProperty(name); else style.setProperty(name, value + 'px');
  };
  const box = (name: string, at?: Box): void => {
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
  set('--bar-side', plan?.slot);
}
