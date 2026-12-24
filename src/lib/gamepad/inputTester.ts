import { dialog } from './focus';
import { buttonName, onFamilyChange } from './buttonNames';
import { buttons, type Button, type Snapshot } from './mapping';
import { keyBadge } from '../ui/gamePanel';

/** Every control as it is now: buttons light up while they are down, sticks show their position. */
export function openInputTester(returnTo?: HTMLElement) {
  const panel = dialog('Controller input tester', [[['options','circle'],'together: close']]);
  panel.el.classList.add('pad-tester');
  const keys = panel.el.appendChild(document.createElement('div'));
  keys.className = 'pad-tester-keys';
  const out = panel.el.appendChild(document.createElement('output'));
  function drawNames() {
    keys.replaceChildren(...buttons.map(button => {
      const key = keyBadge(buttonName(button));
      key.dataset.button = button;
      key.setAttribute('role','img');
      return key;
    }));
  }
  drawNames();
  panel.onClose(onFamilyChange(drawNames));
  function close() {
    panel.close();
    if (returnTo?.isConnected) returnTo.focus();
  }
  const button = panel.touchButton('Close',close);
  button.dataset.padBack = '';
  panel.focusSelf();
  button.focus();
  return { ...panel, close, update(snapshot: Snapshot | null) {
    for (const key of keys.children) {
      const button = (key as HTMLElement).dataset.button as Button, down = !!snapshot?.pressed.has(button);
      key.classList.toggle('down', down);
      key.setAttribute('aria-label', buttonName(button) + (down ? ' down' : ' up'));
    }
    const at = (stick: Snapshot['left']) => stick.map(n => n.toFixed(2)).join(', ');
    const text = snapshot ? 'Left stick: ' + at(snapshot.left) + ' · Right stick: ' + at(snapshot.right)
      : 'No mapped controller. Press and release a button or recalibrate.';
    if (text !== out.textContent) out.textContent = text;
  }};
}
