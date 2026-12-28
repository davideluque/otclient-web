import { watchFade } from './ui/gamePanel';
import { makeDraggable } from './draggable';
import { paneSlot } from './openPanes';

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
    .text-window { z-index: 62; }
    .text-window .content { min-height: calc(100*var(--gp-u)); padding: calc(12*var(--gp-u)) 0; white-space: pre-wrap;
      overflow-wrap: break-word; overflow-wrap: anywhere; font-family: var(--gp-title-font); line-height: 1.5; }
    .text-window textarea.content { width: 100%; height: calc(220*var(--gp-u)); margin-top: calc(10*var(--gp-u)); padding: calc(8*var(--gp-u)) calc(12*var(--gp-u)); resize: none; }
    /* A fade alone says nothing where the last line in view is a blank one: the text ends above a sign. */
    .text-window:not(.editable) .content.more-below { --top: 0px; -webkit-mask-image: linear-gradient(transparent, #000 var(--top), #000 calc(100% - 64*var(--px)), transparent calc(100% - 42*var(--px))); }
    .text-window:not(.editable) .content.more-above.more-below { --top: var(--gp-fade); }
    .text-window .more { display: none; position: relative; flex: none; align-self: center; height: calc(36*var(--px)); margin: calc(-42*var(--px)) 0 calc(6*var(--px)); padding: 0 calc(16*var(--px)); line-height: calc(34*var(--px)); cursor: pointer; /* On the text: it takes no room. */
      background: var(--gp-raised); border: 1px solid var(--gp-frame); border-radius: 3px; }
    .text-window:not(.editable) .content.more-below ~ .more { display: block; }
    .text-window .writer { flex: none; color: var(--gp-soft); font-size: .9em; text-align: right; }
    .text-window .actions { display: none; flex: none; justify-content: flex-end; padding-top: calc(10*var(--gp-u)); }
    /* Sibling margins stand in for flex gap, which the TV's Chromium 79 ignores. */
    .text-window .actions > * + * { margin-left: calc(8*var(--px)); }
    .text-window.editable .actions { display: flex; }
  `;
  document.head.appendChild(style);
}

export function createTextWindow(parent: HTMLElement = document.body): TextWindowHandle {
  ensureStyles();
  const el = document.createElement('div');
  el.className = 'text-window gp-shade';
  el.innerHTML = `<div class="card gp-panel gp-card"><div class="head gp-head"><h2 class="gp-title"></h2><button type="button" class="gp-close" aria-label="Close">✕</button></div><div class="content gp-list"></div><div class="more" aria-hidden="true">More ▾</div><div class="writer"></div><div class="actions"><button type="button" class="cancel gp-button">Cancel</button><button type="button" class="save gp-button">Save</button></div></div>`;
  parent.appendChild(el);
  const card = el.querySelector('.card') as HTMLElement;
  const head = el.querySelector('.head') as HTMLElement;
  const title = head.querySelector('h2') as HTMLElement;
  let content = el.querySelector('.content') as HTMLElement;
  const writer = el.querySelector('.writer') as HTMLElement;
  const actions = el.querySelector('.actions') as HTMLElement;
  const cancel = actions.querySelector('.cancel') as HTMLButtonElement;
  const save = actions.querySelector('.save') as HTMLButtonElement;
  const stopDragging = makeDraggable(card, head, 'letter');

  let stopFade = watchFade(content);
  let currentSave: ((text: string) => void) | undefined;

  const close = (): void => { el.classList.remove('open'); slot.set(false); };
  const slot = paneSlot(close);
  (head.querySelector('button') as HTMLButtonElement).addEventListener('click', close);
  cancel.addEventListener('click', close);
  const more = el.querySelector('.more') as HTMLElement;
  // On by what can be read above the sign, less one line.
  more.addEventListener('click', () => { content.scrollTop += Math.max(content.clientHeight - more.offsetHeight * 2.6, content.clientHeight / 4); });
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
      replacement.className = next.onSave ? 'content gp-list gp-field' : 'content gp-list';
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
      slot.set(true);
      if (replacement instanceof HTMLTextAreaElement) replacement.focus();
    },
    close,
    destroy: () => {
      slot.set(false);
      stopFade();
      stopDragging();
      el.remove();
    },
  };
}
