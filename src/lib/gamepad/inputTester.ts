import { dialog } from './focus';
import { buttonName, combo, liveText } from './buttonNames';
import { buttons, type Snapshot } from './mapping';

export function describePad(pad: Snapshot | null) {
  if (!pad) return 'No mapped controller. Press and release a button or recalibrate.';
  const buttonStates = buttons.map(b => buttonName(b) + ': ' + (pad.pressed.has(b) ? 'down' : 'up'));
  return [buttonStates.slice(0,8).join(' · '),buttonStates.slice(8).join(' · '),
    'Left stick: ' + pad.left.map(n => n.toFixed(2)).join(', '),
    'Right stick: ' + pad.right.map(n => n.toFixed(2)).join(', ')].join('\n');
}

export function openInputTester(returnTo?: HTMLElement) {
  const panel = dialog('Controller input tester');
  const out = document.createElement('output');
  out.style.whiteSpace = 'pre-line';
  panel.el.appendChild(out);
  function close() {
    panel.close();
    if (returnTo?.isConnected) returnTo.focus();
  }
  const button = panel.button('',close);
  panel.onClose(liveText(button, () => 'Close · ' + combo('options','circle')));
  button.dataset.padBack = '';
  button.focus();
  return { ...panel, close, update(snapshot: Snapshot | null) {
    const text = describePad(snapshot);
    if (text !== out.textContent) out.textContent = text;
  }};
}

