/** Leave the finger or mouse down for the picture. Only Chromium lets us split a tap. */
export async function pressAndPicture(button, touch, picture) {
  const page = button.page();
  await button.scrollIntoViewIfNeeded();
  const box = await button.boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  async function held() {
    await page.waitForTimeout(140); // The button has grown to its held size (pressBounce.ts).
    await picture();
  }
  if (!touch) {
    await page.mouse.move(x,y);
    await page.mouse.down();
    await held();
    await page.mouse.up();
    return;
  }
  if (page.context().browser().browserType().name() !== 'chromium') return button.tap();
  const finger = await page.context().newCDPSession(page);
  await finger.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
  await held();
  await finger.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await finger.detach();
}
