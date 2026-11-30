import type { ContainerManager, OpenContainer } from '../containers';
import type { MapTileItem } from '../net/common/types';

type Outcome = 'done' | 'refused' | 'partial' | 'closed' | 'changed' | 'timeout';
const MOVE_SPACING_MS = 180;
const ACK_TIMEOUT_MS = 2500;

/** Wait for the same source window to acknowledge each removal. Equal-looking
 * stacks have distinct slot objects, so consecutive identical stacks are safe. */
export function createContainerLoot(manager: ContainerManager,
  moveFirst: (id: number,item: MapTileItem) => boolean, ended: (id:number, reason:Outcome) => void) {
  let source: OpenContainer | undefined;
  let waiting: readonly MapTileItem[] | null = null;
  let remainder: readonly MapTileItem[] | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function clear() {
    clearTimeout(timer);
    source = undefined;
    waiting = null;
    remainder = null;
  }
  function stop(reason: Outcome) {
    const id = source?.id;
    clear();
    if (id !== undefined) ended(id,reason);
  }
  function next() {
    if (!source) return;
    if (!source.items.length) { stop('done'); return; }
    if (remainder && !sameContents(source.items,remainder)) { stop('changed'); return; }
    remainder = null;
    waiting = [...source.items];
    timer = setTimeout(() => stop('timeout'),ACK_TIMEOUT_MS);
    if (!moveFirst(source.id,waiting[0])) stop('refused');
  }
  function sameContents(a: readonly MapTileItem[], b: readonly MapTileItem[]) {
    return a.length === b.length && a.every((item,i) => item === b[i]);
  }
  function changed() {
    if (!source) return;
    if (manager.get(source.id) !== source) { stop('closed'); return; }
    if (!waiting) {
      if (remainder && !sameContents(source.items,remainder)) stop('changed');
      return;
    }
    const items = source.items;
    if (items.length === waiting.length && items.every((item,i) => item === waiting![i])) return;
    if (items.length === waiting.length - 1 && items.every((item,i) => item === waiting![i+1])) {
      clearTimeout(timer);
      waiting = null;
      if (!items.length) stop('done');
      else { remainder = [...items]; timer = setTimeout(next,MOVE_SPACING_MS); }
      return;
    }
    const first = items[0], old = waiting[0];
    const partial = items.length === waiting.length && first?.id === old.id && (first.count ?? 1) < (old.count ?? 1);
    stop(partial ? 'partial' : 'changed');
  }
  const off = manager.subscribe(changed);
  return {
    get active() { return source?.id ?? null; },
    start(id: number) {
      if (source) return;
      source = manager.get(id);
      if (source) next();
    },
    refuse() { if (source) stop('refused'); },
    cancel() { clear(); },
    destroy() { clear(); off(); },
  };
}
