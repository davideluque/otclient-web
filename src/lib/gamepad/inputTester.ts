import { dialog } from './focus';
import { buttons, type Snapshot } from './mapping';

export function describePad(pad: Snapshot | null) {
  if (!pad) return 'No mapped controller. Press and release a button or recalibrate.';
  const buttonStates = buttons.map(b => b + ': ' + (pad.pressed.has(b) ? 'down' : 'up'));
  return [buttonStates.slice(0,8).join(' · '),buttonStates.slice(8).join(' · '),
    'Left stick: ' + pad.left.map(n => n.toFixed(2)).join(', '),
    'Right stick: ' + pad.right.map(n => n.toFixed(2)).join(', ')].join('\n');
}

export function openInputTester() {
  const panel = dialog('Controller input tester');
  const out = document.createElement('output');
  out.style.whiteSpace = 'pre-line';
  panel.el.appendChild(out);
  panel.button('Close · Options + ○',panel.close).dataset.padBack = '';
  return { ...panel, update(snapshot: Snapshot | null) {
    const text = describePad(snapshot);
    if (text !== out.textContent) out.textContent = text;
  }};
}

