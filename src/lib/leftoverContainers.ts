import { MAX_CONTAINER_ID, type ContainerManager } from './containers';

/** 8.60 hangs up on a client that sends more than 25 messages in a second. */
const AT_ONCE = 8;
const EVERY_MS = 50;
/** A server that describes the open windows after a login has sent them by then. Whether they were read is another question. */
const DESCRIBED_MS = 300;
/** Not every server may answer. */
const SILENT_MS = 3000;

/**
 * A character that stayed online while the connection was gone still has its
 * windows open on the server, and the server closes an open bag when it is used
 * (#876). Some servers describe them to the new session. With `keep`, the numbers known from the session before, those
 * stay (#1296); all others are closed first, since nobody sees them.
 */
export function closeLeftoverContainers(manager: ContainerManager, sendClose: (id: number) => void, done: () => void, keep?: ReadonlySet<number>) {
  const unanswered = new Set<number>();
  let next = 0;
  let timer: ReturnType<typeof setTimeout> | undefined, probe = -1;
  function closeNext(): void {
    const id = next++;
    if (!manager.inUse(id)) { unanswered.add(id); sendClose(id); }
  }
  function goOn(): void {
    closeNext();
    if (next <= MAX_CONTAINER_ID) timer = setTimeout(goOn, EVERY_MS);
    else done();
  }
  function start(): void {
    while (next < AT_ONCE) closeNext();
    timer = setTimeout(goOn, EVERY_MS);
  }
  if (keep) timer = setTimeout(() => {
    // Answers come in order: with this one, every window that the server described has been read, on a slow device too.
    probe = MAX_CONTAINER_ID;
    while (probe && (keep.has(probe) || manager.inUse(probe))) probe--;
    unanswered.add(probe);
    sendClose(probe);
    timer = setTimeout(begin, SILENT_MS);
  }, DESCRIBED_MS); else start();
  function begin(): void {
    clearTimeout(timer);
    probe = -1;
    start();
  }
  return {
    /**
     * True when this close only answers the tidying up: a window asked for since
     * then keeps its number. Answers come in order, so once the window is open
     * the close is a real one.
     */
    answered(id: number): boolean {
      const ours = unanswered.delete(id) && !manager.get(id);
      if (id === probe) begin();
      return ours;
    },
    stop: (): void => clearTimeout(timer),
  };
}
