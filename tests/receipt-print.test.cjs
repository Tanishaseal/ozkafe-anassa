const {test}=require('node:test');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {chromium,expect}=require('@playwright/test');
const baseURL=process.env.TEST_BASE_URL||'http://localhost:3101';
test('Android Bluetooth handoff contains receipt lines and totals for the local RawBT driver', () => {
  const fs = require('node:fs');
  const ts = require('typescript');
  const load = name => {
    const source = fs.readFileSync('src/lib/' + name + '.ts', 'utf8');
    const code = ts.transpileModule(source, {compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
    const exports = {};
    new Function('require','exports',code)(path => load(path.slice(2)), exports);
    return exports;
  };
  const {thermalReceiptIntent} = load('thermalReceipt');
  const order = {orderNumber:'T-42',createdAt:0,subtotal:100,discountPercent:10,taxAmount:4.5,total:94.5,
    items:[{name:'Café Latte',quantity:2,price:50}],isPaid:false,specialInstructions:'Payment method: Cash'};
  const intent = thermalReceiptIntent(order,5);
  assert.match(intent, /#Intent;scheme=rawbt;package=ru\.a402d\.rawbtprinter;/);
  const text = Buffer.from(intent.slice('intent:base64,'.length,intent.indexOf('#')), 'base64').toString('ascii');
  assert(text.includes('\nCASH\n'));
  assert(!text.includes('UNPAID'));
  for (const line of ['T-42','Cafe Latte','2 x 50.00 = 100.00','Discount 10%: -10.00','Payment: Cash','TOTAL INR 94.50']) assert(text.includes(line));
  assert.equal(thermalReceiptIntent({...order,items:[{name:'চা',quantity:1,price:10}]},5),null);
});
if(!baseURL.startsWith('http://localhost:'))throw Error('Local-only receipt tests');

test('Kitchen print PDF includes every receipt row and total outside modal clipping', {timeout:90000}, async()=>{
  const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  try {
    const ctx=await browser.newContext({baseURL});
    assert((await ctx.request.post('/api/kitchen/auth',{data:{email:'tanishaseal20@gmail.com',password:'fixture-staff-password'}})).ok());
    const page=await ctx.newPage();
    for(const count of [2,35]){
      const response=await ctx.request.post('/api/orders',{data:{action:'kitchen_custom_order',customerName:'Print Test',items:Array.from({length:count},(_,i)=>({id:'print-'+i,name:'Receipt dish '+(i+1),price:100,quantity:1})),subtotal:count*100,taxAmount:count*5,total:count*105,isPaid:true}});
      assert(response.ok(),await response.text());
      const {order}=await response.json();
      await page.goto('/kitchen');
      await page.getByRole('button',{name:/Order History/}).click();
      await page.locator('tr').filter({hasText:order.orderNumber}).getByRole('button',{name:'View Bill',exact:true}).click();
      for(const [width,height] of [[390,844],[1440,900]]){
        await page.setViewportSize({width,height});
        await expect(page.getByRole('button',{name:'Print Receipt',exact:true})).toBeVisible();
        const modal = page.locator('.admin-modal-box');
        await modal.hover();
        await page.mouse.wheel(0,4000);
        await expect(page.getByRole('button',{name:'Print Receipt',exact:true})).toBeInViewport();
        await page.emulateMedia({media:'print'});
        const geometry=await page.locator('.kot-print-area').evaluate(el=>{
          const clipped=[];for(let p=el.parentElement;p;p=p.parentElement){const c=getComputedStyle(p);if(['hidden','auto','scroll','clip'].includes(c.overflowY)||c.position==='fixed')clipped.push(p.className||p.tagName);}
          return {top:el.getBoundingClientRect().top,clipped};
        });
        assert.deepEqual(geometry.clipped,[]);
        assert(geometry.top<20,'Receipt starts at page top');
        const file=`scratch/receipt-${count}-${width}.pdf`;
        await page.pdf({path:file,format:'A4',printBackground:true,margin:{top:'5mm',bottom:'5mm',left:'5mm',right:'5mm'}});
        const text=execFileSync('pdftotext',[file,'-'],{encoding:'utf8'});
        for(let i=1;i<=count;i++)assert(text.includes('Receipt dish '+i),'Missing dish '+i);
        assert(text.includes('TOTAL'));assert(text.includes((count*105).toFixed(2)));
        assert(!text.includes('Print Receipt'));assert(!text.includes('Kitchen Order History'));
        await page.emulateMedia({media:'screen'});
      }
      await page.getByRole('button',{name:'Close Receipt',exact:true}).click();
    }
  }finally{await browser.close();}
});
