import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');

it('leaves only the icons, the page that asks for the password and the way in of the TV without a password', () => {
  const site = read('platforms/server/nginx-site.conf.example');
  const open = [...site.matchAll(/location ([^{]+) \{([^}]*)/g)].filter(([, , rules]) => /auth_basic off/.test(rules)).map(([, place]) => place);
  expect(open).toEqual(['~ ^/icon-(48|180|192|512|maskable)\\.png$', '= /door.html', '^~ /enter/', '@enter']);
  expect(site).toContain('error_page 401 /door.html;');
});

it('loads nothing that is behind the password, and never puts the password in an address', () => {
  const door = read('public/door.html');
  expect([...door.matchAll(/(?:src|href)="([^"]+)"/g)].map(([, file]) => file).filter(file => !/^\/icon-(180|192)\.png$/.test(file))).toEqual([]);
  expect(door).not.toMatch(/https?:/);
  // Without the script a browser sends the named fields by itself, by default in the address.
  expect(door).toContain('<form method="post">');
  expect(door).not.toMatch(/<(input|button)[^>]* name=/);
  expect(door).toContain("form-action 'none'");
  expect(door.indexOf("addEventListener('submit'")).toBeLessThan(door.indexOf('if (installed'));
  expect(door).toContain('event.preventDefault()');
});
