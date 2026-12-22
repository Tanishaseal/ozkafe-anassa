const { test } = require('node:test');
const { chromium, expect } = require('@playwright/test');
const QRCode = require('qrcode');
const baseURL = 'http://localhost:3102';

test('Owner sees one keyless link and can scan locally, stop and retry', {timeout:45000}, async () => {
  const browser = await chromium.launch({executablePath:process.env.TEST_CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  try {
    const page = await browser.newPage({baseURL});
    const res = await page.request.post('/api/admin/auth', {data:{email:'Sknishanali25@gmail.com',password:'fixture-staff-password'}});
    expect(res.ok()).toBeTruthy();
    await page.addInitScript(async src => {
      const img = new Image();
      img.src = src;
      let calls = 0;
      navigator.mediaDevices.getUserMedia = async () => {
        if (++calls === 1) throw new DOMException('Denied','NotAllowedError');
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 400;
        const stream = canvas.captureStream(10);
        window.track = stream.getVideoTracks()[0];
        if (calls === 2) canvas.getContext('2d').drawImage(img,0,0,400,400);
        return stream;
      };
    }, await QRCode.toDataURL(baseURL+'/',{width:400}));
    await page.goto('/admin');
    await page.getByTitle('Tables & QR Codes').click();
    const link = page.getByRole('link',{name:'Test Scan Link'});
    await expect(link).toHaveCount(1);
    await expect(link).toHaveAttribute('href','/');
    await page.setViewportSize({width:360,height:700});
    const scan = page.getByRole('button',{name:'Scan QR code'});
    await scan.click();
    await expect(page.getByText(/Camera permission was denied/)).toBeVisible();
    await scan.click();
    await expect(page.getByText(/Matches the main menu/)).toBeVisible({timeout:10000});
    expect(await page.evaluate(()=>window.track.readyState)).toBe('ended');
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
    await scan.click();
    await expect.poll(()=>page.evaluate(()=>window.track.readyState)).toBe('live');
    await page.getByRole('button',{name:'Stop camera'}).click();
    await expect.poll(()=>page.evaluate(()=>window.track.readyState)).toBe('ended');
  } finally { await browser.close(); }
});
