const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require('@playwright/test');

test('QR standee fits the card and follows the current ordering address', async () => {
  const browser = await chromium.launch({
    executablePath: process.env.TEST_CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  });
  try {
    const page = await browser.newPage({ baseURL: process.env.TEST_BASE_URL || 'http://localhost:3101' });
    await page.goto('/qr');
    const code = page.getByAltText('OZKAFE Customer Ordering QR Code');
    const address = page.getByLabel('Website Link');
    const save = page.getByRole('button', { name: 'Save PNG' });
    await expect(code).toBeVisible();
    for (const [width, height] of [[320, 568], [390, 844], [844, 390], [768, 1024], [1440, 900]]) {
      await page.setViewportSize({ width, height });
      const frame = await page.locator('.qr-canvas-box').boundingBox();
      const card = await page.locator('.qr-card-single').boundingBox();
      const image = await code.boundingBox();
      assert(frame.x > card.x && frame.x + frame.width < card.x + card.width);
      assert(Math.abs(image.width - image.height) < 1);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    await address.fill('');
    await expect(code).toHaveCount(0);
    await expect(save).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Print Standee Card' })).toBeDisabled();
    await address.fill('cafe.example/order?table=1');
    await expect(page.getByRole('link', { name: /Visit/ })).toHaveAttribute('href', 'https://cafe.example/order?table=1');
    const download = page.waitForEvent('download');
    await save.click();
    assert.equal((await download).suggestedFilename(), 'OZKAFE_Anassa_Order_QR.png');
  } finally {
    await browser.close();
  }
});
