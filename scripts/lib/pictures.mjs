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

/** How many pixels differ between two screenshots. The browser can draw the edge of a round button a shade differently: compare with a small number, not with zero. */
export const differentPixels = (page,...shots) => page.evaluate(async shots => {
  const [a,b] = await Promise.all(shots.map(async data => {
    const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + data)).blob());
    const canvas = new OffscreenCanvas(image.width,image.height), context = canvas.getContext('2d');
    context.drawImage(image,0,0);
    return new Uint32Array(context.getImageData(0,0,image.width,image.height).data.buffer);
  }));
  return a.length === b.length ? a.filter((pixel,i) => pixel !== b[i]).length : Infinity;
},shots.map(shot => shot.toString('base64')));
