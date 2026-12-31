import { expect } from '@playwright/test';

/** Presses the right arrow of a setting until it says `name`, as a player does. `group`: the setting by its name. */
export async function choose(group, name) {
  const chosen = group.locator('[aria-pressed=true]'), next = group.locator('xpath=..').getByRole('button', { name: 'Next', exact: true });
  for (let i = 0; i < 12 && await chosen.textContent() !== name; i++) await next.click();
  await expect(chosen).toHaveText(name);
}
