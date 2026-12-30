import { MAX_CONTAINER_ID, type ContainerManager } from './containers';

/** 8.60 hangs up on a client that sends more than 25 messages in a second. */
const AT_ONCE = 8;
const EVERY_MS = 50;

/**
 * A character that stayed online while the connection was gone still has its
 * windows open on the server, and the server closes an open bag when it is used
 * (#876). A new session starts without windows, so it closes the leftovers first.
 */
export function closeLeftoverContainers(manager: ContainerManager, sendClose: (id: number) => void, done: () => void) {
  const unanswered = new Set<number>();
  let next = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function closeNext(): void {
    const id = next++;
    if (!manager.inUse(id)) { unanswered.add(id); sendClose(id); }
  }
  function goOn(): void {
    closeNext();
    if (next <= MAX_CONTAINER_ID) timer = setTimeout(goOn, EVERY_MS);
    else done();
  }
  while (next < AT_ONCE) closeNext();
  timer = setTimeout(goOn, EVERY_MS);
  return {
    /**
     * True when this close only answers the tidying up: a window asked for since
     * then keeps its number. Answers come in order, so once the window is open
     * the close is a real one.
     */
    answered: (id: number): boolean => unanswered.delete(id) && !manager.get(id),
    stop: (): void => clearTimeout(timer),
  };
}
