import { afterEach, describe, expect, it, vi } from 'vitest';
import { homeScreenPage } from '../lib/homeScreen/choice';
import { keepPictures } from '../lib/homeScreen/homeScreen';

const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const safari = iphone + ' Version/17.4 Mobile/15E148 Safari/604.1';
const android = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15';
const phone = { userAgent: safari, maxTouchPoints: 5, width: 390, height: 844, standalone: false, skipped: false };

describe('keeping the downloaded pictures', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it.each(['browser', 'ios', 'standalone'])('asks only from the home screen and ignores refusal: %s', async mode => {
    const persist = vi.fn().mockRejectedValue(Error('denied'));
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(display-mode: standalone)' && mode === 'standalone' }));
    vi.stubGlobal('navigator', { standalone: mode === 'ios', storage: { persist } });
    await keepPictures();
    expect(persist).toHaveBeenCalledTimes(mode === 'browser' ? 0 : 1);
  });
});

describe('homeScreenPage', () => {
  it.each([
    ['Safari', safari, 'iphone-safari'],
    ['Chrome on iPhone', iphone + ' CriOS/123.0.6312.52 Mobile/15E148 Safari/604.1', 'iphone-other'],
    ['Firefox on iPhone', iphone + ' FxiOS/124.0 Mobile/15E148 Safari/605.1.15', 'iphone-other'],
    ['WhatsApp', safari + ' WhatsApp/2.24.6.77', 'iphone-other'],
    ['Instagram', iphone + ' Mobile/15E148 Instagram 320.0.0.12.108 (iPhone15,2; iOS 17_4; en_US; en-US; scale=3.00; 1179x2556)', 'iphone-other'],
    ['Facebook', iphone + ' Mobile/15E148 [FBAN/FBIOS;FBAV/456.0.0.35.106;FBBV/564321098;FBDV/iPhone14,5;]', 'iphone-other'],
    ['an embedded iPhone browser', iphone + ' Mobile/15E148', 'iphone-other'],
    ['Chrome on Android', android, 'android'],
    ['Samsung Internet', 'Mozilla/5.0 (Linux; Android 13; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36', 'android'],
    ['Android in an app', 'Mozilla/5.0 (Linux; Android 12; Pixel 5 Build/SP1A.210812.015; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/108.0.5359.128 Mobile Safari/537.36', 'android'],
    ['iPad', 'Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1', 'none'],
    ['iPad with a desktop user agent', mac, 'none'],
    ['Android tablet', android.replace(' Mobile', ''), 'none'],
    ['Mac', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', 'none'],
    ['Windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36', 'none'],
    ['webOS TV', 'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/79.0.3945.130 Safari/537.36', 'none'],
    ['unknown phone', 'Mozilla/5.0 (Mobile) AppleWebKit/537.36', 'none'],
  ])('%s, even on a small touch screen', (_, userAgent, page) => {
    expect(homeScreenPage({ ...phone, userAgent })).toBe(page);
  });

  it.each([safari, android])('uses the screen and the launch, %s', userAgent => {
    const device = { ...phone, userAgent };
    expect(homeScreenPage({ ...device, width: 568, height: 320 })).toBe(homeScreenPage(device));
    expect(homeScreenPage({ ...device, width: 600, height: 960 })).toBe('none');
    expect(homeScreenPage({ ...device, width: 1024, height: 768 })).toBe('none');
    expect(homeScreenPage({ ...device, width: 0 })).toBe('none');
    expect(homeScreenPage({ ...device, maxTouchPoints: 0 })).toBe('none');
    expect(homeScreenPage({ ...device, standalone: true })).toBe('none');
    expect(homeScreenPage({ ...device, skipped: true })).toBe('none');
  });
});
