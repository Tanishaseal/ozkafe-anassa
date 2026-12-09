const test = require('node:test');
const assert = require('node:assert/strict');
const {chromium, expect, request} = require('@playwright/test');
const baseURL = process.env.TEST_BASE_URL || 'http://localhost:3101';
if (!baseURL.startsWith('http://localhost:')) throw Error('Local test only');

test('Each panel enforces its email allowlist and password', async () => {
  for (const [email, admin, kitchen] of [
    ['tanishaseal20@gmail.com', true, true],
    ['sonmarinventure@gmail.com', true, true],
    ['mamonix109@gmail.com', true, true],
    ['unknown@example.com', false, false],
  ]) {
    for (const [role, allowed] of [['admin',admin], ['kitchen',kitchen]]) {
      const ctx = await request.newContext({baseURL});
      try {
        const path = '/api/' + role + '/auth';
        const floorStaff = email === 'mamonix109@gmail.com';
        const login = await ctx.post(path,{data:{email,password:floorStaff ? 'fixture-kitchen-password' : 'fixture-staff-password'}});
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
    const email = 'Primerolexyt704@gmail.com';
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
    await page.getByRole('button',{name:'Audit Logs',exact:true}).click();
    await expect(page.getByRole('option',{name:'All Actors'})).toBeAttached();
    await expect(page.getByLabel('Audit verification code')).toHaveCount(0);
    page.on('dialog', d => d.accept());
    await page.getByTitle('Click to view & customize account').click();
    await page.getByRole('button', {name:/Lock Console & Sign Out/}).click();
    await expect(page.getByLabel('Email address')).toHaveValue('');
    await expect(page.getByLabel('Password',{exact:true})).toHaveValue('');
    await expect(page.getByText(/Security Guard · 100% Pure Veg/)).toHaveCount(0);
    assert.equal(await page.evaluate(() => localStorage.getItem('oz_last_id_admin')), null);
  } finally { await browser.close(); }
});
