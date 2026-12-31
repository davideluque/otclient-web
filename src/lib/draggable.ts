import { bindVisualViewport, readVisualViewport } from './chat/viewportChat';
import { VIEWPORT_EVENT } from './jamera/viewport';
import { hasChatStrip, mouseComputer } from './ui/chatStrip';
import { readPlayArea } from './safeArea';

type Place = [left: number, top: number];
const KEY = 'otclient.windows', PUT_BACK = 'otclient:windows-put-back';
let kept: Record<string, Place> | null = null;

/** Where the windows of a computer were moved to, by name. */
function keptPlaces(): Record<string, Place> {
  if (kept) return kept;
  kept = {};
  try {
    for (const [name, place] of Object.entries(JSON.parse(localStorage.getItem(KEY) ?? '{}'))) {
      if (Array.isArray(place) && place.length === 2 && place.every(Number.isFinite)) kept[name] = place as Place;
    }
  } catch { /* As if none was moved. */ }
  return kept;
}

function keepPlaces(places: Record<string, Place>): void {
  kept = places;
  try { localStorage.setItem(KEY, JSON.stringify(places)); } catch { /* Session only. */ }
}

export const movedWindows = (): number => Object.keys(keptPlaces()).length;

export function putWindowsBack(): void {
  keepPlaces({});
  window.dispatchEvent(new Event(PUT_BACK));
}

/** On a phone and in a small window each panel has one place (ui/phone.css), and so has a window in a column of the computer. */
const canMove = (panel: HTMLElement): boolean => document.documentElement.classList.contains('tv-layout') && !panel.closest('.side');

/** Make a fixed panel movable by dragging a dedicated header/handle. With mouse and keyboard its place is kept under its name. */
export function makeDraggable(panel: HTMLElement, handle: HTMLElement, name: string): () => void {
  handle.style.cursor = 'grab';
  handle.style.touchAction = 'none';

  const hasRoom = (): boolean => canMove(panel);
  let activePointer: number | null = null;
  let offsetX = 0;
  let offsetY = 0;
  let panelWidth = 0;
  let panelHeight = 0;
  let moved = false;

  /** Where the player put it. In a smaller window it stands elsewhere meanwhile. */
  let wanted: Place | null = null;

  const moveTo = (x: number, y: number): void => {
    const viewport = readVisualViewport();
    const bottom = hasChatStrip() && parseFloat(document.documentElement.style.getPropertyValue('--world-bottom'));
    const area = readPlayArea(viewport.width, bottom || viewport.height);
    const left = viewport.offsetLeft + area.x;
    const maxLeft = left + Math.max(0, area.width - panelWidth);
    const placed = Math.min(maxLeft, Math.max(left, x));
    // On a big screen the status area stays free too (#775).
    const status = document.documentElement.classList.contains('tv-layout') ? document.querySelector('.hud')?.getBoundingClientRect() : undefined;
    const top = Math.max(viewport.offsetTop + area.y, status && placed < status.right ? status.bottom : 0);
    const maxTop = Math.max(top, viewport.offsetTop + area.y + area.height - panelHeight);
    panel.style.left = `${placed}px`;
    panel.style.top = `${Math.min(maxTop, Math.max(top, y))}px`;
  };

  /** Centered and right-anchored panels get an explicit viewport point, or their first place back. */
  const pin = (on: boolean): void => {
    Object.assign(panel.style, on
      ? { position: 'fixed', right: 'auto', bottom: 'auto', transform: 'none', margin: '0' }
      : { position: '', left: '', top: '', right: '', bottom: '', transform: '', margin: '' });
  };

  const settle = (): void => {
    // Several bags share one block: only the title in the hand moves it.
    if (activePointer === null && panel.dataset.inHand) return;
    if (!hasRoom()) { putBack(); return; }
    if (activePointer === null && document.documentElement.classList.contains('computer')) {
      wanted = mouseComputer() ? keptPlaces()[name] ?? null : null;
      pin(wanted !== null);
    }
    if (!wanted) return;
    const rect = panel.getBoundingClientRect();
    // A hidden panel reports zero. Its last visible size still keeps its
    // saved position reachable when reopened after a rotation.
    if (rect.width) panelWidth = rect.width;
    if (rect.height) panelHeight = rect.height;
    moveTo(...wanted);
  };

  const putBack = (): void => { wanted = null; pin(false); };

  const onMove = (event: PointerEvent): void => {
    if (event.pointerId !== activePointer || !hasRoom()) return;
    event.preventDefault();
    moveTo(event.clientX - offsetX, event.clientY - offsetY);
    wanted = [parseFloat(panel.style.left), parseFloat(panel.style.top)];
    moved = true;
  };

  const keep = (): void => {
    if (activePointer !== null) delete panel.dataset.inHand;
    if (moved && wanted && mouseComputer()) keepPlaces({ ...keptPlaces(), [name]: wanted });
    moved = false;
  };

  const finish = (event: PointerEvent): void => {
    if (event.pointerId !== activePointer) return;
    keep();
    activePointer = null;
    handle.style.cursor = 'grab';
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', finish);
    window.removeEventListener('pointercancel', finish);
  };

  const onDown = (event: PointerEvent): void => {
    if (activePointer !== null || !hasRoom()) return;
    if (!event.isPrimary || event.button !== 0) return;
    if (!(event.target instanceof Element)
      || event.target.closest('button, input, select, textarea, a')) return;
    const rect = panel.getBoundingClientRect();
    activePointer = event.pointerId;
    panel.dataset.inHand = 'yes';
    offsetX = event.clientX - rect.left;
    offsetY = event.clientY - rect.top;
    panelWidth = rect.width;
    panelHeight = rect.height;
    wanted = [rect.left, rect.top];
    pin(true);
    panel.style.left = `${rect.left}px`;
    panel.style.top = `${rect.top}px`;
    handle.style.cursor = 'grabbing';
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
  };

  handle.addEventListener('pointerdown', onDown);
  const stopViewport = bindVisualViewport(settle);
  window.addEventListener(VIEWPORT_EVENT, settle);
  window.addEventListener(PUT_BACK, putBack);
  // Another layout can make the panel larger where it stands, and a hidden one has its size only when it opens.
  const sizes = typeof ResizeObserver === 'function' ? new ResizeObserver(settle) : null;
  sizes?.observe(panel);
  settle();
  return () => {
    // A bag that is drawn again in the middle of a move ends the move there.
    keep();
    activePointer = null;
    stopViewport();
    window.removeEventListener(VIEWPORT_EVENT, settle);
    window.removeEventListener(PUT_BACK, putBack);
    sizes?.disconnect();
    handle.removeEventListener('pointerdown', onDown);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', finish);
    window.removeEventListener('pointercancel', finish);
  };
}
