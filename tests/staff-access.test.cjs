const test = require('node:test');
const assert = require('node:assert/strict');
const {chromium, expect, request} = require('@playwright/test');
const baseURL = process.env.TEST_BASE_URL || 'http://localhost:3101';
if (!baseURL.startsWith('http://localhost:')) throw Error('Local test only');

test('Each panel enforces its email allowlist and password', async () => {
  for (const [email, admin, kitchen] of [
    ['tanishaseal20@gmail.com', true, true],
    ['sonmarinventure@gmail.com', true, true],
    ['mamonix109@gmail.com', false, true],
    ['unknown@example.com', false, false],
  ]) {
    for (const [role, allowed] of [['admin',admin], ['kitchen',kitchen]]) {
      const ctx = await request.newContext({baseURL});
      try {
        const path = '/api/' + role + '/auth';
        const login = await ctx.post(path,{data:{email,password:'fixture-staff-password'}});
        assert.equal(login.ok(), allowed, email + ' ' + role);
        assert.equal((await ctx.get(path)).ok(), allowed);
        assert.equal((await ctx.get('/api/audit-logs?export=csv')).ok(), allowed && role === 'admin');
        assert.equal((await ctx.get('/api/orders?all=true')).ok(), allowed && role === 'admin');
        assert.equal((await ctx.post(path,{data:{action:'renew'}})).ok(),allowed);
        if (allowed) {
          const cookie = (await ctx.storageState()).cookies.find(c => c.name === 'oz_' + role + '_token');
          assert(cookie.httpOnly && cookie.expires > Date.now()/1000 + 29*86400);
          await ctx.delete(path);
          assert.equal((await ctx.get(path)).status(),401);
        }
      } finally { await ctx.dispose(); }
    }
  }
});

test('Owner can sign in on a phone, reopen admin and access audits', async () => {
  const browser = await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  try {
    const page = await browser.newPage({baseURL, viewport:{width:320,height:568}});
    await page.goto('/admin');
    await page.getByLabel('Email address').fill('sonmarinventure@gmail.com');
    await page.getByLabel('Password').fill('fixture-staff-password');
    await page.getByRole('button',{name:/sign in|unlock/i}).click();
    await expect(page.locator('.admin-layout')).toBeVisible();
    await page.reload();
    await expect(page.locator('.admin-layout')).toBeVisible();
    await page.setViewportSize({width:1440,height:900});
    await page.getByRole('button',{name:'Audit Logs',exact:true}).click();
    await expect(page.getByRole('option',{name:'All Actors'})).toBeAttached();
    await expect(page.getByLabel('Audit verification code')).toHaveCount(0);
  } finally { await browser.close(); }
});
