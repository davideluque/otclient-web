import './markers.css';
import { dialog, selectAndBack } from '../gamepad/focus';
import type { PadInputDetail } from '../ui/gamePanel';
import { markerPicture } from './markerIcons';
import { MARKER_TEXT_MAX, markerIcons, type MapMarker } from './markers';

const names: Record<MapMarker['icon'], string> = {
  star: 'Star', flag: 'Flag', house: 'House', coin: 'Coin', bag: 'Bag', sword: 'Sword', skull: 'Skull',
  cross: 'Cross', question: 'Question mark', exclamation: 'Exclamation mark',
};

export interface MarkerEdit {
  marker: MapMarker;
  /** It is on the map already, so it can be deleted. */
  known: boolean;
  save(marker: MapMarker): void;
  remove(): void;
  closed(): void;
}

/** A small panel at the bottom to choose a picture and a few words for a mark, so its place on the map stays in view. */
export function openMarkerEditor({ marker, known, save, remove, closed }: MarkerEdit): { close(): void } {
  const panel = dialog(known ? 'Edit marker' : 'New marker', known
    ? [selectAndBack[0], [['triangle'], 'Delete'], [['circle'], 'Cancel']] : [selectAndBack[0], [['circle'], 'Cancel']]);
  panel.el.classList.add('marker-editor');
  panel.onClose(closed);
  let icon = marker.icon;
  const row = document.createElement('div'), line = document.createElement('div');
  row.className = 'marker-icons';
  line.className = 'marker-line';
  panel.el.append(row, line);
  const field = document.createElement('input');
  field.type = 'text';
  field.className = 'gp-field';
  field.maxLength = MARKER_TEXT_MAX;
  field.value = marker.text;
  field.placeholder = 'A few words';
  field.setAttribute('aria-label', 'Marker text');

  const buttons = markerIcons.map(name => {
    const button = panel.button('', () => { icon = name; show(); done.focus(); }, row);
    button.setAttribute('aria-label', names[name]);
    button.appendChild(markerPicture(name));
    return button;
  });
  function show(): void {
    buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(markerIcons[i] === icon)));
  }
  line.appendChild(field);
  const done = panel.button('Save', () => { save({ ...marker, icon, text: field.value }); panel.close(); }, line);
  const drop = () => { remove(); panel.close(); };
  if (known) panel.touchButton('Delete', drop, line);
  panel.touchButton('Cancel', panel.close, line).dataset.padBack = '';
  panel.el.dataset.padInput = '';
  panel.el.addEventListener('pad-input', event => {
    const { input } = (event as CustomEvent<PadInputDetail>).detail;
    if (input !== 'triangle' && input !== 'back') return;
    event.preventDefault();
    if (input === 'back') panel.close(); else if (known) drop();
  });
  show();
  buttons[markerIcons.indexOf(icon)].focus({ preventScroll: true });
  return { close: panel.close };
}
