const {test}=require('node:test'),assert=require('node:assert/strict');
const {request}=require('@playwright/test');
const baseURL=process.env.TEST_BASE_URL||'http://localhost:3101';
if(!baseURL.startsWith('http://localhost:'))throw Error('Local only');
const json=async r=>{assert(r.ok(),await r.text());return r.json();};
test('Staff email + shared PIN; both owners need OTP; regular staff cannot read/export/purge/proxy audits',async()=>{
 const staff=await request.newContext({baseURL,extraHTTPHeaders:{'x-forwarded-for':'127.0.0.131'}});
 const owner=await request.newContext({baseURL,extraHTTPHeaders:{'x-forwarded-for':'127.0.0.132'}});
 try{
  const email='new.staff@example.com';
  assert.equal((await staff.post('/api/auth/otp',{data:{action:'login_with_pin',identifier:email,pin:'0000',consoleType:'admin'}})).status(),401);
  for(const consoleType of ['admin','kitchen']){
   const login=await json(await staff.post('/api/auth/otp',{data:{action:'login_with_pin',identifier:email,pin:'1234',consoleType}}));
   assert.equal(login.user.email,email);assert.deepEqual(login.user.roles,['admin','kitchen']);
   assert.equal((await staff.get('/api/'+consoleType+'/auth')).status(),200);
  }
  for(const suffix of ['','?export=csv'])assert.equal((await staff.get('/api/audit-logs'+suffix)).status(),403);
  assert.equal((await staff.post('/api/audit-logs',{data:{action:'send_code'}})).status(),403);
  assert.equal((await staff.get('/api/supabase-proxy/rest/v1/audit_logs')).status(),401);
  assert.equal((await staff.post('/api/admin',{data:{action:'purge_database'}})).status(),403);
  await json(await staff.patch('/api/settings',{data:{orderCooldownSeconds:0}}));
  for(const email of ['tanishaseal20@gmail.com','sonmarinventure@gmail.com']){
   await json(await owner.post('/api/auth/otp',{data:{action:'login_with_pin',identifier:email,pin:'1234',consoleType:'admin'}}));
   assert.equal((await owner.get('/api/audit-logs')).status(),403);
   const sent=await json(await owner.post('/api/audit-logs',{data:{action:'send_code'}}));
   assert(sent.previewOtp);
   assert.equal((await owner.post('/api/audit-logs',{data:{action:'verify_code',code:'000000'}})).status(),400);
   await json(await owner.post('/api/audit-logs',{data:{action:'verify_code',code:sent.previewOtp}}));
   const logs=await json(await owner.get('/api/audit-logs'));
   assert(logs.logs.some(l=>l.details.includes('new.staff@example.com')&&l.action==='SETTINGS_UPDATED'));
   assert.equal((await owner.get('/api/audit-logs?export=csv')).status(),200);
   assert.equal((await owner.post('/api/audit-logs',{data:{action:'verify_code',code:sent.previewOtp}})).status(),400);
   await json(await owner.delete('/api/admin/auth'));
   assert.equal((await owner.get('/api/audit-logs')).status(),401);
  }
 }finally{await staff.dispose();await owner.dispose();}
});

const {chromium,expect}=require('@playwright/test');
test('Audit owner email verification works in the admin interface; staff cannot see its navigation',{timeout:45000},async()=>{
 const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
 try{
  const context=await browser.newContext({baseURL});
  await json(await context.request.post('/api/auth/otp',{data:{action:'login_with_pin',identifier:'another.staff@example.com',pin:'1234',consoleType:'admin'}}));
  const page=await context.newPage();await page.goto('/admin');
  await expect(page.locator('.admin-layout')).toBeVisible();
  await expect(page.getByRole('button',{name:'Audit Logs',exact:true})).toHaveCount(0);
  await expect(page.getByTitle('Bill Settlement & Floor Collections')).toHaveCount(0);
  await json(await context.request.post('/api/auth/otp',{data:{action:'login_with_pin',identifier:'sonmarinventure@gmail.com',pin:'1234',consoleType:'admin'}}));
  await page.reload();await page.getByRole('button',{name:'Audit Logs',exact:true}).click();
  await expect(page.getByText('Verify your email to view Audits & Logs')).toBeVisible();
  const sent=page.waitForResponse(r=>r.url().endsWith('/api/audit-logs')&&r.request().method()==='POST');
  await page.getByRole('button',{name:'Send email code'}).click();
  const otp=await(await sent).json();assert(otp.previewOtp);
  await page.getByLabel('Audit verification code').fill(otp.previewOtp);
  await page.getByRole('button',{name:'Verify code',exact:true}).click();
  await expect(page.getByText('Verify your email to view Audits & Logs')).toHaveCount(0);
  await page.screenshot({path:'scratch/owner-audit-access.png'});
 }finally{await browser.close();}
});
