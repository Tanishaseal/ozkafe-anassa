const {test}=require('node:test'),assert=require('node:assert/strict');
const {chromium,expect}=require('@playwright/test');
const baseURL=process.env.TEST_BASE_URL||'http://localhost:3101';
if(!baseURL.startsWith('http://localhost:'))throw Error('Local-only test');
test('Kitchen chimes for first new order after an empty queue and reuses unlocked audio',{timeout:40000},async()=>{
 const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
 try{
  const context=await browser.newContext({baseURL});
  assert((await context.request.post('/api/auth/otp',{data:{action:'login_with_pin',identifier:'tanishaseal20@gmail.com',pin:'1234',consoleType:'kitchen'}})).ok());
  await context.addInitScript(()=>{
   window.__audio={contexts:0,tones:0};
   class TestAudioContext {
    constructor(){window.__audio.contexts++;this.state='suspended';this.currentTime=0;this.destination={};}
    async resume(){this.state='running';} async close(){this.state='closed';}
    createOscillator(){return {frequency:{setValueAtTime(){}},connect(){},start(){window.__audio.tones++;},stop(){}};}
    createGain(){return {gain:{setValueAtTime(){},exponentialRampToValueAtTime(){}},connect(){}};}
   }
   window.AudioContext=TestAudioContext;
  });
  let orders=[];
  await context.route('**/api/orders?status=active*',route=>route.fulfill({json:orders}));
  const page=await context.newPage();await page.goto('/kitchen');
  await expect(page.locator('.kds-column')).toHaveCount(1);
  await page.locator('body').click({position:{x:5,y:5}});
  assert.equal(await page.evaluate(()=>window.__audio.contexts),1);
  assert.equal(await page.evaluate(()=>window.__audio.tones),0);
  orders=[{id:'sound-test',orderNumber:'SOUND-TEST',tableNumber:'Takeaway',customerName:'Sound Test',items:[],status:'received',createdAt:Date.now(),updatedAt:Date.now(),total:0,subtotal:0,taxAmount:0,isPaid:false}];
  await page.evaluate(()=>Object.defineProperty(document,'hidden',{configurable:true,get:()=>true}));
  await expect.poll(()=>page.evaluate(()=>window.__audio.tones),{timeout:15000}).toBe(2);
  assert.equal(await page.evaluate(()=>window.__audio.contexts),1);
  await page.waitForTimeout(5500);
  assert.equal(await page.evaluate(()=>window.__audio.tones),2);
 }finally{await browser.close();}
});
