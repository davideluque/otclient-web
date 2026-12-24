import { watchFade } from './ui/gamePanel';
import { makeDraggable } from './draggable';

export interface TextWindowContent {
  title: string;
  text: string;
  writer?: string;
  /** When present, render an editor and submit its current value here. */
  onSave?: (text: string) => void;
  maxLength?: number;
}

export interface TextWindowHandle {
  readonly el: HTMLElement;
  show(content: TextWindowContent): void;
  close(): void;
  destroy(): void;
}

const STYLE_ID = 'text-window-style';

function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .text-window { position: fixed; top: 0; right: 0; bottom: 0; left: 0; z-index: 62; display: none;
      align-items: center; justify-content: center; background: rgba(0,0,0,.55);
      font-family: var(--gp-font); font-weight: 500; font-feature-settings: "lnum","tnum"; }
    .text-window.open { display: flex; }
    .text-window .card { width: min(88vw, 380px); max-height: min(70vh, 520px);
      display: flex; flex-direction: column; overflow: hidden;
      background: var(--gp-surface); color: var(--gp-text); border: 1px solid var(--gp-frame);
      border-radius: 4px; }
    .text-window .head { display: flex; align-items: center; justify-content: space-between;
      padding: 9px 12px; font-weight: 700; color: var(--gp-gold); font-family: var(--gp-title-font); border-bottom: 1px solid var(--gp-divider); font-size: 0.94rem; }
    .text-window .head button { background: none; border: 0; color: var(--gp-soft);
      font-size: 1rem; padding: 2px 6px; cursor: pointer; }
    .text-window .content { padding: 14px; white-space: pre-wrap;
      overflow-wrap: break-word; overflow-wrap: anywhere; font-family: var(--gp-title-font); font-size: 0.99rem;
      line-height: 1.5; min-height: 90px; }
    .text-window textarea.content { box-sizing: border-box; width: calc(100% - 28px);
      margin: 14px; resize: vertical; background: var(--gp-sunken); color: var(--gp-text);
      border: 1px solid var(--gp-frame); border-radius: 4px; outline: none; }
    .text-window .writer { padding: 0 14px 12px; color: var(--gp-soft);
      font-size: 0.81rem; text-align: right; }
    .text-window .actions { display: none; justify-content: flex-end;
      padding: 0 14px 14px; }
    /* Sibling margins stand in for flex gap, which the TV's Chromium 79 ignores. */
    .text-window .actions > * + * { margin-left: 8px; }
    .text-window.editable .actions { display: flex; }
    .text-window .actions button { min-height: 34px; padding: 0 14px;
      border: 1px solid var(--gp-frame); border-radius: 4px; background: var(--gp-raised);
      color: var(--gp-text); font: inherit; cursor: pointer; }
    .text-window .actions .save { border-color: #6d965c; background: #294326; }
  `;
  document.head.appendChild(style);
}

export function createTextWindow(parent: HTMLElement = document.body): TextWindowHandle {
  ensureStyles();
  const el = document.createElement('div');
  el.className = 'text-window';
  el.innerHTML = `<div class="card"><div class="head"><span></span><button type="button" aria-label="Close">✕</button></div><div class="content gp-list"></div><div class="writer"></div><div class="actions"><button type="button" class="cancel">Cancel</button><button type="button" class="save">Save</button></div></div>`;
  parent.appendChild(el);
  const card = el.querySelector('.card') as HTMLElement;
  const head = el.querySelector('.head') as HTMLElement;
  const title = head.querySelector('span') as HTMLElement;
  let content = el.querySelector('.content') as HTMLElement;
  const writer = el.querySelector('.writer') as HTMLElement;
  const actions = el.querySelector('.actions') as HTMLElement;
  const cancel = actions.querySelector('.cancel') as HTMLButtonElement;
  const save = actions.querySelector('.save') as HTMLButtonElement;
  const stopDragging = makeDraggable(card, head);

  let stopFade = watchFade(content);
  let currentSave: ((text: string) => void) | undefined;

  const close = (): void => el.classList.remove('open');
  (head.querySelector('button') as HTMLButtonElement).addEventListener('click', close);
  cancel.addEventListener('click', close);
  save.addEventListener('click', () => {
    if (!(content instanceof HTMLTextAreaElement) || !currentSave) return;
    save.disabled = true;
    currentSave(content.value);
    close();
  });
  el.addEventListener('click', (event) => { if (event.target === el) close(); });

  return {
    el,
    show: (next) => {
      title.textContent = next.title;
      currentSave = next.onSave;
      const replacement = next.onSave
        ? document.createElement('textarea')
        : document.createElement('div');
      replacement.className = 'content gp-list';
      replacement.dataset.padScroll = '';
      if (replacement instanceof HTMLTextAreaElement) {
        replacement.value = next.text;
        if (next.maxLength !== undefined) replacement.maxLength = next.maxLength;
      } else {
        replacement.textContent = next.text || '(blank)';
      }
      content.replaceWith(replacement);
      content = replacement;
      stopFade();
      stopFade = watchFade(content);
      writer.textContent = next.writer ? `— ${next.writer}` : '';
      save.disabled = false;
      el.classList.toggle('editable', Boolean(next.onSave));
      el.classList.add('open');
      if (replacement instanceof HTMLTextAreaElement) replacement.focus();
    },
    close,
    destroy: () => {
      stopFade();
      stopDragging();
      el.remove();
    },
  };
}
