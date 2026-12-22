const test = require('node:test');
const assert = require('node:assert/strict');
const {chromium, expect, request} = require('@playwright/test');
const baseURL = process.env.TEST_BASE_URL || 'http://localhost:3101';
if (!baseURL.startsWith('http://localhost:')) throw Error('Local test only');

test('Each panel enforces its email allowlist and password', async () => {
  for (const [email, admin, kitchen] of [
    ['tanishaseal20@gmail.com', true, true],
    ['sonmarinventure@gmail.com', true, true],
    ['Sknishanali25@gmail.com', true, true],
    ['primerolexyt704@gmail.com', false, false],
    ['mamonix109@gmail.com', true, true],
    ['unknown@example.com', false, false],
  ]) {
    for (const [role, allowed] of [['admin',admin], ['kitchen',kitchen]]) {
      const changedAccount = /^(sknishanali25|primerolexyt704)@/i.test(email);
      const ctx = await request.newContext({baseURL: changedAccount ? 'http://localhost:3102' : baseURL});
      try {
        const path = '/api/' + role + '/auth';
        const floorStaff = email === 'mamonix109@gmail.com';
        const login = await ctx.post(path,{data:{email,password:floorStaff || email.startsWith('primerolex') ? 'fixture-kitchen-password' : 'fixture-staff-password'}});
        assert.equal(login.ok(), allowed, email + ' ' + role);
        assert.equal((await ctx.get(path)).ok(), allowed);
        assert.equal((await ctx.get('/api/audit-logs?export=csv')).ok(), allowed && role === 'admin' && !floorStaff);
        assert.equal((await ctx.get('/api/orders?all=true')).ok(), allowed && role === 'admin' && !floorStaff);
        assert.equal((await ctx.get('/api/orders?status=active')).ok(), allowed);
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

test('Dedicated kitchen account edits its own profile and uses only its own password', async () => {
  const ctx = await request.newContext({baseURL});
  try {
    const email = 'Mamonix109@gmail.com';
    const login = (panel, address, password) => ctx.post('/api/' + panel + '/auth', {data:{email:address,password}});
    assert.ok((await login('admin', email, 'fixture-kitchen-password')).ok());
    const dashboard = await (await ctx.get('/api/admin')).json();
    assert.equal(dashboard.success,true);
    assert.equal(dashboard.stats,undefined);
    assert.equal(dashboard.settings.adminPin,undefined);
    assert.equal((await ctx.patch('/api/settings', {data:{}})).ok(), false);
    assert.equal((await ctx.post('/api/admin?action=update_staff', {data:{}})).status(), 403);
    assert.equal((await ctx.get('/api/audit-logs')).ok(), false);
    await ctx.delete('/api/admin/auth');
    assert.equal((await login('kitchen', email, 'fixture-staff-password')).status(), 401);
    assert.equal((await login('admin', 'sonmarinventure@gmail.com', 'fixture-kitchen-password')).status(), 401);
    assert.ok((await login('kitchen', email, 'fixture-kitchen-password')).ok());
    assert.equal((await ctx.get('/api/orders?all=true')).status(), 401);
    assert.ok((await login('admin', 'sonmarinventure@gmail.com', 'fixture-staff-password')).ok());
    const profile = '/api/auth/profile?panel=kitchen';
    const saved = await ctx.patch(profile, {data:{name:'Kitchen Team',phone:'9999999980'}});
    assert.ok(saved.ok());
    const user = (await (await ctx.get(profile)).json()).user;
    assert.equal(user.email, email.toLowerCase());
    assert.equal(user.name, 'Kitchen Team');
    assert.equal(user.phone, '9999999980');
    assert.deepEqual(user.roles, ['kitchen']);
    assert.equal((await (await ctx.get('/api/auth/profile?panel=admin')).json()).user.email, 'sonmarinventure@gmail.com');
    const audit = await (await ctx.get('/api/audit-logs')).json();
    assert.ok(audit.logs.some(log => log.action === 'STAFF_ACTIVITY' && log.details.includes(email.toLowerCase()) && log.details.includes('update_staff') && log.details.includes('403')));
  } finally { await ctx.dispose(); }
});

test('Staff see Audit Logs on mobile but cannot open or download records', async () => {
  const browser = await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  try {
    const page = await browser.newPage({baseURL, viewport:{width:375,height:667}});
    const login = await page.request.post('/api/admin/auth',{data:{email:'mamonix109@gmail.com',password:'fixture-kitchen-password'}});
    assert.ok(login.ok());
    await page.goto('/admin');
    await page.getByTitle('Open Navigation').click();
    const dialog = page.waitForEvent('dialog').then(async d => {
      const message = d.message();
      await d.dismiss();
      return message;
    });
    await page.getByRole('button',{name:'Audit Logs',exact:true}).click();
    assert.match(await dialog,/do not have access/);
    await expect(page.getByText('Refresh Logs')).toHaveCount(0);
    for (const suffix of ['', '?export=csv']) {
      assert.equal((await page.request.get('/api/audit-logs'+suffix)).status(),403);
    }
  } finally { await browser.close(); }
});

test('Owner can sign in on a phone, reopen admin and access audits', async () => {
  const browser = await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  try {
    const page = await browser.newPage({baseURL, viewport:{width:320,height:568}});
    await page.addInitScript(() => {
      if (!sessionStorage.getItem('legacy-login-seeded')) {
        localStorage.setItem('oz_last_id_admin', 'previous@example.com');
        sessionStorage.setItem('legacy-login-seeded', '1');
      }
    });
    await page.goto('/admin');
    await expect(page.getByLabel('Email address')).toHaveValue('');
    await page.getByLabel('Email address').fill('sonmarinventure@gmail.com');
    await page.getByLabel('Password',{exact:true}).fill('fixture-staff-password');
    await page.getByRole('button',{name:'Show password'}).click();
    await expect(page.getByLabel('Password',{exact:true})).toHaveAttribute('type','text');
    await page.getByRole('button',{name:'Hide password'}).click();
    await expect(page.getByLabel('Password',{exact:true})).toHaveAttribute('type','password');
    await page.getByRole('button',{name:/sign in|unlock/i}).click();
    await expect(page.locator('.admin-layout')).toBeVisible();
    await page.reload();
    await expect(page.locator('.admin-layout')).toBeVisible();
    await page.setViewportSize({width:1440,height:900});
    await page.locator('.admin-sidebar-nav').getByText('Settings',{exact:true}).click();
    const tagline = page.locator('.admin-form-group').filter({hasText:'Tagline'}).locator('input');
    await tagline.fill('Draft during background refresh');
    await page.waitForResponse(r => new URL(r.url()).pathname === '/api/admin' && r.request().method() === 'GET');
    await expect(tagline).toHaveValue('Draft during background refresh');
    const save = page.waitForResponse(r => r.request().method() === 'PATCH' && r.url().endsWith('/api/admin'));
    await page.getByRole('button',{name:/Save All Configuration Changes/}).click();
    const saved = await save;
    assert(saved.ok());
    assert.deepEqual(saved.request().postDataJSON(), {tagline:'Draft during background refresh'});
    const publicMenu = await (await page.request.get('http://localhost:3102/api/menu')).json();
    assert.equal(publicMenu.settings.tagline,'Draft during background refresh');
    await page.getByRole('button',{name:'Audit Logs',exact:true}).click();
    await expect(page.getByRole('option',{name:'All Actors'})).toBeAttached();
    await expect(page.locator('.admin-table tbody tr td:nth-child(4)').first()).toBeVisible();
    await page.route('**/api/audit-logs*', route => route.fulfill({status:503}), {times:1});
    await page.getByText('Refresh Logs').click();
    await expect(page.getByText(/Could not load audit logs/)).toBeVisible();
    await page.getByText('Refresh Logs',{exact:true}).click();
    await expect(page.locator('.admin-table tbody tr td:nth-child(4)').first()).toBeVisible();
    await expect(page.getByLabel('Audit verification code')).toHaveCount(0);
    page.on('dialog', d => d.accept());
    await page.getByTitle('Click to view & customize account').click();
    await expect(page.getByText('Profile Avatar Color')).toHaveCount(0);
    await page.getByRole('button', {name:/Lock Console & Sign Out/}).click();
    await expect(page.getByLabel('Email address')).toHaveValue('');
    await expect(page.getByLabel('Password',{exact:true})).toHaveValue('');
    await expect(page.getByText(/Security Guard · 100% Pure Veg/)).toHaveCount(0);
    assert.equal(await page.evaluate(() => localStorage.getItem('oz_last_id_admin')), null);
  } finally { await browser.close(); }
});
