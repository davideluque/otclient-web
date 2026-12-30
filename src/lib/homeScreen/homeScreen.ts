import { GAME_NAME } from '../gameName';
import { homeScreenPage } from './choice';
import template from './homeScreen.html?raw';
import './homeScreen.css';

const SKIP_KEY = 'otclient.homeScreen.skip';

interface InstallPrompt extends Event {
  prompt(): Promise<void>;
}

// play.html listens while the game modules are still loading.
declare global {
  interface Window {
    keepInstallPrompt: (event: Event) => void;
    gameInstallPrompt?: InstallPrompt;
  }
}

function skipped(): boolean {
  try { return localStorage.getItem(SKIP_KEY) === '1'; } catch { return false; }
}

function standalone(): boolean {
  return matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

export async function keepPictures(): Promise<void> {
  try {
    if (standalone()) await navigator.storage?.persist?.();
  } catch { /* The browser decides how long it keeps the pictures. */ }
}

async function copyAddress(button: HTMLButtonElement, address: HTMLInputElement): Promise<void> {
  try {
    await navigator.clipboard.writeText(location.href);
  } catch {
    // Leave the address selected for a manual copy if the browser blocks both ways.
    address.value = location.href;
    address.hidden = false;
    address.focus();
    address.select();
    try { if (!document.execCommand('copy')) return; } catch { return; }
  }
  address.hidden = true;
  button.textContent = 'Copied';
}

export function beforeLogin(root: HTMLElement, start: (root: HTMLElement) => void): void {
  window.removeEventListener('beforeinstallprompt', window.keepInstallPrompt);
  const page = import.meta.env.MODE === 'tv' || new URLSearchParams(location.search).has('tv') ? 'none' : homeScreenPage({
    userAgent: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints,
    width: screen.width, height: screen.height, skipped: skipped(),
    standalone: standalone() || matchMedia('(display-mode: fullscreen)').matches,
  });
  let offer = window.gameInstallPrompt;
  delete window.gameInstallPrompt;
  if (page === 'none') return start(root);

  const frame = document.createElement('div');
  frame.className = 'jamera-login home-screen';
  frame.innerHTML = template;
  frame.querySelector('h1')!.textContent = GAME_NAME;
  const part = (role: string) => frame.querySelector<HTMLElement>(`[data-role="${role}"]`)!;
  const steps = frame.querySelector('ol')!;
  const install = part('install');
  if (page === 'iphone-other') {
    part('safari').hidden = false;
    const copy = frame.querySelector<HTMLButtonElement>('[data-role=copy]')!;
    copy.onclick = () => void copyAddress(copy, frame.querySelector('input')!);
  }

  function showOffer(event: Event): void {
    if (typeof (event as InstallPrompt).prompt !== 'function') return;
    event.preventDefault();
    offer = event as InstallPrompt;
    steps.hidden = true;
    install.hidden = false;
  }
  function stopListening(): void {
    window.removeEventListener('beforeinstallprompt', showOffer);
    window.removeEventListener('appinstalled', installed);
  }
  function installed(): void {
    stopListening();
    offer = undefined;
    install.hidden = true;
    part('menu').hidden = true;
    part('add').hidden = true;
    steps.hidden = false;
    frame.querySelector('p')!.textContent = 'The game is installed.';
  }
  if (page === 'android') {
    part('share').hidden = true;
    part('menu').hidden = false;
    part('iphone-add').hidden = true;
    part('android-add').hidden = false;
    if (offer) showOffer(offer);
    window.addEventListener('beforeinstallprompt', showOffer);
    window.addEventListener('appinstalled', installed);
    install.onclick = async () => {
      const prompt = offer;
      offer = undefined;
      install.hidden = true;
      steps.hidden = false;
      try { await prompt?.prompt(); } catch { /* The menu steps still work. */ }
    };
  }
  part('skip').onclick = () => {
    try { localStorage.setItem(SKIP_KEY, '1'); } catch { /* This visit only. */ }
    stopListening();
    frame.remove();
    start(root);
  };
  root.append(frame);
}
