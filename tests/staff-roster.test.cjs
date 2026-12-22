const { test } = require('node:test');
const { chromium, expect } = require('@playwright/test');

test('Owner roster follows sign-ins across panels and preserves breaks on renewal', {timeout:60000}, async () => {
  const browser = await chromium.launch({executablePath:process.env.TEST_CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  try {
    const owner = await browser.newPage({baseURL:'http://localhost:3101'});
    const other = await browser.newContext({baseURL:'http://localhost:3102'});
    const email = 'sknishanali25@gmail.com';
    const login = async (client, panel, address) => {
      const res = await client.post('/api/'+panel+'/auth',{data:{email:address,password:'fixture-staff-password'}});
      expect(res.ok()).toBeTruthy();
    };
    await login(owner.request, 'admin', 'tanishaseal20@gmail.com');
    await owner.goto('/admin');
    await owner.getByTitle('Staff Shift Roster').click();
    const cards = owner.locator('.admin-staff-card');
    await expect(cards).toHaveCount(4);
    const card = cards.filter({hasText:email});
    const read = async () => (await (await owner.request.get('/api/admin?view=roster')).json()).staff.find(s=>s.email===email);
    await login(other.request,'kitchen',email);
    await expect(card).toContainText('Kitchen',{timeout:10000});
    await expect(card.locator('.admin-staff-btn.active')).toContainText('On Duty');
    const first = await read();
    expect(first.lastPanel).toBe('kitchen');
    expect(first.lastLoginAt).toBeGreaterThan(0);
    const saved = await other.request.patch('/api/auth/profile?panel=kitchen',{data:{name:'Roster Test',phone:'9999999912'}});
    expect(saved.ok()).toBeTruthy();
    await expect(card).toContainText('Roster Test',{timeout:10000});
    await expect(card).toContainText('9999999912');
    const save = owner.waitForResponse(r=>r.url().includes('action=update_staff'));
    await card.getByRole('button',{name:'Break'}).click();
    expect((await save).ok()).toBeTruthy();
    expect((await other.request.post('/api/kitchen/auth',{data:{action:'renew'}})).ok()).toBeTruthy();
    expect((await read()).status).toBe('break');
    expect((await read()).lastLoginAt).toBe(first.lastLoginAt);
    await login(other.request,'admin',email);
    await expect(card).toContainText('Admin',{timeout:10000});
    await expect(card.locator('.admin-staff-btn.active')).toContainText('On Duty');
    expect((await read()).lastLoginAt).toBeGreaterThan(first.lastLoginAt);
    await expect(card).toHaveCount(1);
    await owner.setViewportSize({width:320,height:640});
    expect(await card.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  } finally { await browser.close(); }
});
