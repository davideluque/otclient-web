import { test as base } from '@playwright/test';

// These suites sometimes lose the login form before the mock server sees a request.
// Keep the browser's startup evidence on the runner, where CI's text reporter can show it.
export const test = base.extend({
  page: async ({ page }, use, info) => {
    const start = performance.now();
    const entries = [];
    function record(text) {
      if (entries.length < 24) entries.push(Math.round(performance.now() - start) + ' ms  ' + text);
    }
    function resourceName(rawUrl) {
      const url = new URL(rawUrl);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return url.protocol;
      const version = url.searchParams.get('v');
      return url.pathname + (version && /^[a-f0-9]{8}$/i.test(version) ? '?v=' + version : '');
    }
    page.on('response', response => {
      const type = response.request().resourceType();
      if (type !== 'document' && type !== 'script') return;
      const name = resourceName(response.url());
      if (type === 'document' || response.status() >= 400 ||
          /\/main\.ts$|\/\.vite\/deps\/pixi__js\.js(?:\?|$)/.test(name)) {
        record('HTTP ' + response.status() + ' ' + type + ' ' + name);
      }
    });
    page.on('requestfailed', request => {
      if (['document', 'script'].includes(request.resourceType())) {
        record('Request failed ' + resourceName(request.url()) + ' ' + request.failure()?.errorText);
      }
    });
    page.on('pageerror', error => record('Page error ' + error.message.slice(0, 200)));
    page.on('console', message => {
      if (message.type() === 'error') record('Console error ' + message.text().slice(0, 200));
    });
    page.on('domcontentloaded', () => record('DOMContentLoaded'));
    let stateAtLoad;
    page.on('load', () => {
      record('load');
      stateAtLoad = page.evaluate(() => {
        const input = document.querySelector('.jamera-login input[name="account"]');
        return { readyState: document.readyState, loginInput: !!input, loginVisible: !!(input && input.getClientRects().length) };
      }).catch(() => undefined);
    });

    await use(page);
    if (info.status !== info.expectedStatus) {
      const state = await stateAtLoad;
      const body = ['Document at load: ' + JSON.stringify(state ?? 'unavailable'), ...entries].join('\n');
      // The default CI reporter truncates text attachments. Print the bounded timeline in full.
      console.log('Browser startup for ' + info.title + '\n' + body);
    }
  },
});
