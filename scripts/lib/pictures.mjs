/** Keep the labels and layout in both pictures. Only the live FPS and ping numbers change on their own. */
export const hideMetricValues = '.game-metrics b { visibility:hidden }';

/** How many pixels differ between two screenshots. The browser can draw the edge of a round button a shade differently: compare with a small number, not with zero. After the first touch it can also round the whole page's colours by up to 3 of 256 steps: that does not count. */
export const differentPixels = (page,...shots) => page.evaluate(async shots => {
  const [a,b] = await Promise.all(shots.map(async data => {
    const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + data)).blob());
    const canvas = new OffscreenCanvas(image.width,image.height), context = canvas.getContext('2d');
    context.drawImage(image,0,0);
    return context.getImageData(0,0,image.width,image.height).data;
  }));
  if (a.length !== b.length) return Infinity;
  let different = 0;
  for (let i = 0; i < a.length; i += 4) if ([0,1,2].some(c => Math.abs(a[i+c] - b[i+c]) > 4)) different++;
  return different;
},shots.map(shot => shot.toString('base64')));
