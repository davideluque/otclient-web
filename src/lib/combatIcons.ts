const svg = (body: string) => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" aria-hidden="true">' + body + '</svg>';
const limbs = 'fill="none" stroke="currentColor" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"';

export const chase = svg(`<circle cx="20" cy="4.8" r="3.3" fill="currentColor"/>
  <path d="M18.5 10.5L16 18L21 22L21.5 29M16 18L13 23.5L8 25.5M18.5 10.5L13 13L11.5 17.5M18.5 10.5L22.5 15L27.5 14.5" ${limbs}/>
  <path d="M2.5 9H8.5M1.5 14.5H7M2.5 20H7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>`);
export const stand = svg(`<circle cx="16" cy="4.8" r="3.3" fill="currentColor"/>
  <path d="M16 10.5V18.5M16 18.5L13.2 26M16 18.5L18.8 26M16 10.5L11.5 17M16 10.5L20.5 17" ${limbs}/>
  <path d="M7 29.5H25" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>`);

export const loot = svg(`<path d="M16 2V14M10.5 8.5L16 14L21.5 8.5" ${limbs}/>
  <path d="M8 12C-2 15 10 20 16 20S34 15 24 12M6 17L4 25Q4 30 10 30H22Q28 30 28 25L26 17"
    fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"/>`);

export const hand = svg(`<g fill="none" stroke="currentColor" stroke-linecap="round">
  <path d="M10.8 17V6.8M16.4 17V3.5M22 17V4.3M27.6 18V8.4" stroke-width="3.1"/>
  <path d="M12.4 25.2L4 17.5" stroke-width="3.9"/></g>
  <path d="M9.25 17H29.15V22.5C29.15 27.5 25.5 30.5 20.5 30.5H18.5C15.5 30.5 13.5 29.5 11.8 27.3L9.25 24.5z" fill="currentColor"/>`);
export const fist = svg(`<g transform="translate(-2.5 1)">
  <g transform="translate(0 1.5)" fill="currentColor">
    <path d="M10.8 21H21.6V32.5H10.8zM6.3 13H25.7V18.5C25.7 22 23.5 24.5 20 24.5H12.5C9 24.5 6.3 22 6.3 18.5z"/>
    <g stroke="var(--hole)" stroke-width="1.2">
      <rect x="6.2" y="7.6" width="5.4" height="10" rx="2.5"/>
      <rect x="10.9" y="6.4" width="5.4" height="11.2" rx="2.5"/>
      <rect x="15.6" y="6.6" width="5.4" height="11" rx="2.5"/>
      <rect x="20.3" y="7.9" width="5.4" height="9.7" rx="2.5"/>
      <rect x="5.6" y="14.9" width="14.6" height="5.8" rx="2.9"/>
    </g>
  </g>
  <path d="M16 .8V4.1M5.8 2.4L8 5.2M26.2 2.4L24 5.2" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></g>`);

const blade = '<path fill="currentColor" d="M4 28l-1-2 6-6-4-4 2-2 4 3L24 4l6-2-2 6-13 13 3 4-2 2-4-4-6 6z"/>';
const guard = '<path fill="currentColor" fill-rule="evenodd" d="M16 2l12 4v8q0 10-12 16Q4 24 4 14V6zm-1.6 5v4H9v3h5.4v9h3.2v-9H23v-3h-5.4V7z"/>';
export const sword = svg(blade);
export const shield = svg(guard);
export const swordAndShield = svg('<g transform="translate(24 0) scale(-.8 .8)">' + blade
  + '</g><g transform="translate(12 11) scale(.66)">' + guard + '</g>');
