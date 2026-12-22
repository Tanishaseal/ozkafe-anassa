const { test } = require('node:test');
const { chromium, expect } = require('@playwright/test');
const baseURL = process.env.TEST_BASE_URL || 'http://localhost:3101';
if (!/^http:\/\/localhost:\d+$/.test(baseURL)) throw Error('Local-only test');

test('Stalled photo and API requests do not freeze the three panels', { timeout: 60000 }, async () => {
  const browser = await chromium.launch({ executablePath: process.env.TEST_CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  try {
    async function panel(name) {
      const page = await browser.newPage({ baseURL, viewport: { width: name === 'admin' ? 1366 : 390, height: 844 } });
      const auth = await page.request.post('/api/' + name + '/auth', {
        data: { email: 'tanishaseal20@gmail.com', password: 'fixture-staff-password' },
      });
      expect(auth.ok()).toBeTruthy();
      return page;
    }
    const admin = await panel('admin');
    const kitchen = await panel('kitchen');
    const menu = await browser.newPage({ baseURL });
    let stats = 0, orders = 0, history = 0, menuReads = 0;
    await admin.route('**/api/admin', route => { if (++stats > 1) return route.continue(); });
    await kitchen.route('**/api/orders?status=active*', route => {
      if (++orders > 1) return route.fulfill({ json: [] });
    });
    await kitchen.route('**/api/orders?history=true*', route => { history++; return route.fulfill({ json: [] }); });
    await menu.route('**/api/menu', route => { if (++menuReads > 1) return route.continue(); });
    await menu.route('**/_next/image?**', route => {
      const path = new URL(route.request().url()).searchParams.get('url');
      if (!path?.startsWith('/menu-photos/')) return route.continue();
    });
    await Promise.all([admin.goto('/admin'), kitchen.goto('/kitchen'), menu.goto('/', { waitUntil: 'domcontentloaded' })]);
    await admin.getByTitle('Menu Management', { exact: true }).click();
    await expect(admin.locator('tr').filter({ hasText: 'Americano' }).first()).toBeVisible();
    expect(stats).toBe(1);
    await menu.locator('#splash-screen').waitFor({state:'detached'});
    await menu.locator('.thumbnail-item[title="Americano"]').click();
    const image = menu.locator('.hero-slide-item img');
    await expect.poll(() => image.evaluate(img => new URL(img.currentSrc || img.src).pathname), { timeout: 8000 })
      .toBe('/menu-photos/hc-3.webp');
    await expect.poll(() => menu.locator('.thumbnail-item.active img').evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
    await expect.poll(() => image.evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
    await expect.poll(() => orders, { timeout: 20000 }).toBeGreaterThan(1);
    expect(history).toBe(0);
    await kitchen.getByRole('button', { name: /Order History/ }).click();
    await expect.poll(() => history).toBeGreaterThan(0);
    await expect.poll(() => stats).toBeGreaterThan(1);
    await expect.poll(() => menuReads, { timeout: 16000 }).toBeGreaterThan(1);
  } finally {
    await browser.close();
  }
});
