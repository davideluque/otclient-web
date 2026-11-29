import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { controllerFlow, fakeController, verifyHatRoll } from './controller-flow.mjs';
import { mockAssets } from './mock-assets.mjs';

const [executablePath, url] = process.argv.slice(2);
if (!executablePath || !url || !process.env.PUPPETEER_2_DIR) {
  throw Error('Set PUPPETEER_2_DIR to the directory containing the old Puppeteer installation. Pass Chromium path and the hosted TV URL.');
}
const requireOld = createRequire(resolve(process.env.PUPPETEER_2_DIR,'package.json'));
const browser = await requireOld('puppeteer').launch({executablePath, dumpio:true, args:[
  '--use-gl=swiftshader',
  ...(process.env.TV_CI_CONTAINER === '1' ? ['--no-sandbox'] : []),
]});
try {
  const version = await browser.version();
  console.log('Browser',version);
  if (!/Chrome\/79\./.test(version)) throw Error('Expected Chromium 79, got ' + version);
  await mkdir('test-results/chromium79',{recursive:true});
  for (const [width,height] of [[1280,720],[1920,1080]]) {
    console.log('Opening viewport',width,height);
    const page = await browser.newPage();
    console.log('Page target ready');
    const errors = [];
    page.on('pageerror', e => { errors.push(e.message); console.error(e.stack || e.message); });
    page.on('console', msg => console.log('Browser',msg.type(),msg.text()));
    page.on('requestfailed', req => console.error('Request failed',req.url(),req.failure()));
    await page.setViewport({width,height});
    await page.evaluateOnNewDocument(fakeController);
    await page.setRequestInterception(true);
    page.on('request', req => {
      const name = new URL(req.url()).pathname.split('/').pop();
      if (Object.hasOwn(mockAssets,name)) req.respond({status:200,contentType:'application/octet-stream',body:mockAssets[name]});
      else req.continue();
    });
    try {
      await controllerFlow(page,url,true,false,async () => {
        await page.screenshot({path:'test-results/chromium79/' + width + 'x' + height + '-world.png'});
        await verifyHatRoll(page);
      });
      if (errors.length) throw Error(errors.join('\n'));
    } catch (error) {
      await page.screenshot({path:'test-results/chromium79/' + width + 'x' + height + '-failure.png'}).catch(console.error);
      throw error;
    }
    await page.close();
  }
} finally { await browser.close(); }
