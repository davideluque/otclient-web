/** Keep the labels and layout in both pictures. Only the live FPS and ping numbers change on their own. */
export const hideMetricValues = '.game-metrics b { visibility:hidden }';

/** A picture for comparing, once nothing moves any more: a creature glides on after the server has moved it. */
export async function stillPicture(page) {
  for (let last = await page.screenshot(), i = 0; ; i++) {
    await page.waitForTimeout(200);
    const now = await page.screenshot();
    if (i === 20 || await differentPixels(page,last,now) === 0) return now;
    last = now;
  }
}

/** How many pixels differ between two screenshots. One or two shades of 255 are the browser's rounding, which nobody sees. It can draw the edge of a round button differently too: compare with a small number, not with zero. */
export const differentPixels = (page,...shots) => page.evaluate(async shots => {
  const [a,b] = await Promise.all(shots.map(async data => {
    const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + data)).blob());
    const canvas = new OffscreenCanvas(image.width,image.height), context = canvas.getContext('2d');
    context.drawImage(image,0,0);
    return context.getImageData(0,0,image.width,image.height).data;
  }));
  if (a.length !== b.length) return Infinity;
  let count = 0;
  for (let i = 0; i < a.length; i += 4) if ([0,1,2,3].some(k => Math.abs(a[i + k] - b[i + k]) > 2)) count++;
  return count;
},shots.map(shot => shot.toString('base64')));
