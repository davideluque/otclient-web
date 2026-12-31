// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { onPadChange } from '../lib/ui/gamePanel';

const root = document.documentElement;
const reported = () => new Promise(done => setTimeout(done));
let stop = () => {};
afterEach(() => { stop(); root.className = ''; delete root.dataset.padFamily; });

it('draws a panel again when the controller comes or goes, not when a class that is not there is taken away', async () => {
  root.className = 'computer';
  const changed = vi.fn();
  stop = onPadChange(changed);
  root.setAttribute('class', 'computer'); // The browser reports this too, as for classList.remove() of a missing one.
  root.classList.remove('switches-left');
  await reported();
  expect(changed).not.toHaveBeenCalled();
  root.classList.add('pad-input');
  await reported();
  expect(changed).toHaveBeenCalledTimes(1);
  root.dataset.padFamily = 'xbox';
  await reported();
  expect(changed).toHaveBeenCalledTimes(2);
});
