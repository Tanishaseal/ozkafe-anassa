const { test } = require('node:test');
const { chromium, expect } = require('@playwright/test');
const sharp = require('sharp');
const decode = require('jsqr');

async function checkQR(input, width) {
  const {data, info} = await sharp(input).resize(width).ensureAlpha().raw().toBuffer({resolveWithObject:true});
  expect(decode(new Uint8ClampedArray(data), info.width, info.height)?.data).toBe('https://anassa.ozkafe.in/');
}

test('Permanent menu QR downloads and prints without a poster', {timeout:60000}, async () => {
  const browser = await chromium.launch({executablePath:process.env.TEST_CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  try {
    const page = await browser.newPage({baseURL:'http://localhost:3102'});
    const res = await page.request.post('/api/admin/auth', {data:{email:'Sknishanali25@gmail.com',password:'fixture-staff-password'}});
    expect(res.ok()).toBeTruthy();
    await page.goto('/admin');
    await page.getByTitle('Tables & QR Codes').click();
    const print = page.getByRole('button',{name:'Print QR code'});
    await expect(print).toBeEnabled();
    await expect(page.getByText(/Scan QR code|Test Scan Link|Download poster|Print poster/i)).toHaveCount(0);
    expect((await page.request.get('/images/ozkafe-menu-poster.png')).status()).toBe(404);
    {
      const name = 'Download QR image';
      const pending = page.waitForEvent('download');
      await page.getByRole('link',{name}).click();
      const file = await pending;
      expect(file.suggestedFilename()).toMatch(/\.png$/);
      await checkQR(await file.path(), 640);
    }
    for (const width of [320,390,768,1366]) {
      await page.setViewportSize({width,height:800});
      for (const el of [page.locator('.menu-qr-art'),print]) {
        const box = await el.boundingBox();
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x+box.width).toBeLessThanOrEqual(width+1);
      }
    }
    await page.evaluate(()=>{window.print=()=>{window.printed=true;};});
    await print.click();
    expect(await page.evaluate(()=>window.printed)).toBeTruthy();
    await page.emulateMedia({media:'print'});
    await expect(page.locator('.menu-qr-tools')).toBeHidden();
    await expect(page.locator('.admin-sidebar')).toBeHidden();
    await expect(page.locator('.menu-qr-art')).toBeVisible();
    await checkQR(await page.locator('.menu-qr-art').screenshot(), 640);
    const pdf = await page.pdf({format:'A4',margin:{top:'8mm',bottom:'8mm',left:'8mm',right:'8mm'}});
    expect(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)).toHaveLength(1);
  } finally { await browser.close(); }
});
