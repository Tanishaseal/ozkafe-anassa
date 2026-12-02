const {test}=require('node:test');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {chromium,expect}=require('@playwright/test');
const baseURL=process.env.TEST_BASE_URL||'http://localhost:3101';
if(!baseURL.startsWith('http://localhost:'))throw Error('Local-only receipt tests');

test('Kitchen print PDF includes every receipt row and total outside modal clipping', {timeout:90000}, async()=>{
  const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  try {
    const ctx=await browser.newContext({baseURL});
    assert((await ctx.request.post('/api/auth/otp',{data:{action:'login_with_pin',identifier:'tanishaseal20@gmail.com',pin:'1234',consoleType:'kitchen'}})).ok());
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
        // Mimic a user scrolling the bill before opening print preview.
        await page.locator('.admin-modal-box').evaluate(el=>{el.scrollTop=el.scrollHeight;});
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
