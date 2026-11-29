

test('cancelling a queued reconnect returns to the login form and disarms every retry', async ({page}) => {
  let gameConnections = 0;
  page.on('websocket', ws => { if (ws.url().endsWith('/game')) gameConnections++; });
  await enter(page, '46810');
  await drop(page);
  await page.getByRole('button', {name: 'Reconnect', exact: true}).click();
  await expect(page.getByRole('button', {name: 'Cancel queue'})).toBeVisible();
  await page.getByRole('button', {name: 'Cancel queue'}).click();
  await expect(page.getByRole('button', {name: 'Log in'})).toBeEnabled();
  await expect(page.getByRole('button', {name: 'Reconnect', exact: true})).toHaveCount(0);
  await expect(page.getByRole('button', {name: 'Return to login'})).toHaveCount(0);
  await page.waitForTimeout(4500);
  expect(gameConnections).toBe(3);
});
