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
    assert((await ctx.request.post('/api/kitchen/auth',{data:{email:'tanishaseal20@gmail.com',password:'fixture-staff-password'}})).ok());
    const page=await ctx.newPage();
    await page.addInitScript(() => {
      window.print = () => { window.lastPrintedBill = document.querySelector('.kot-print-area')?.outerHTML; };
    });
    for(const count of [2,35]){
      const method = count === 2 ? 'Cash' : 'UPI';
      const response=await ctx.request.post('/api/orders',{data:{action:'kitchen_custom_order',specialInstructions:'Payment method: '+method,customerName:'Print Test',items:Array.from({length:count},(_,i)=>({id:'print-'+i,name:'Receipt dish '+(i+1)+(i === 0 ? ' Loaded Veggie Pizza with Extra Mushrooms' : ''),price:100,quantity:1})),subtotal:count*100,taxAmount:count*5,total:count*105,isPaid:true}});
      assert(response.ok(),await response.text());
      const {order}=await response.json();
      await page.goto('/kitchen');
      await page.getByRole('button',{name:/Order History/}).click();
      const row = page.locator('tr').filter({hasText:order.orderNumber});
      await row.getByRole('button',{name:'Print Bill',exact:true}).click();
      await page.waitForFunction(() => Boolean(window.lastPrintedBill));
      const direct = await page.evaluate(() => window.lastPrintedBill);
      assert.doesNotMatch(direct, /christmas|discount|10% off/i);
      await page.getByRole('button',{name:'Close Receipt'}).click();
      await row.getByRole('button',{name:'View Bill',exact:true}).click();
      assert.equal(await page.locator('.kot-print-area').evaluate(el=>el.outerHTML), direct);
      for(const [width,height] of [[320,640],[390,844],[1440,900]]){
        await page.setViewportSize({width,height});
        await expect(page.getByRole('button',{name:'Print Receipt',exact:true})).toBeVisible();
        if (width < 641) await expect(page.getByRole('button',{name:'Print Receipt',exact:true})).toBeInViewport();
        const modal = page.locator('.admin-modal-box');
        const separated = await page.locator('.kitchen-receipt-items tbody tr').first().evaluate(row => {
          const bounds = [...row.cells].map(cell => {
            const range = document.createRange(); range.selectNodeContents(cell); return range.getBoundingClientRect();
          });
          return bounds.every((box,i) => !i || box.left >= bounds[i-1].right + 2);
        });
        assert(separated, 'Receipt columns have space between their contents');
        await modal.hover();
        await page.mouse.wheel(0,4000);
        await expect(page.getByRole('button',{name:'Print Receipt',exact:true})).toBeInViewport();
        await page.emulateMedia({media:'print'});
        const geometry=await page.locator('.kot-print-area').evaluate(el=>{
          const clipped=[];for(let p=el.parentElement;p;p=p.parentElement){const c=getComputedStyle(p);if(['hidden','auto','scroll','clip'].includes(c.overflowY)||c.position==='fixed')clipped.push(p.className||p.tagName);}
          return {top:el.getBoundingClientRect().top,width:el.getBoundingClientRect().width,clipped};
        });
        assert.deepEqual(geometry.clipped,[]);
        assert(Math.abs(geometry.width * 25.4 / 96 - 72) < 0.1, 'Receipt prints 72 mm wide');
        assert(geometry.top<20,'Receipt starts at page top');
        const file=`scratch/receipt-${count}-${width}.pdf`;
        await page.pdf({path:file,width:'80mm',height:'297mm',printBackground:true,margin:{top:'5mm',bottom:'5mm',left:'4mm',right:'4mm'}});
        const text=execFileSync('pdftotext',[file,'-'],{encoding:'utf8'});
        assert(text.replace(/\s+/g,' ').includes('Payment mode: '+method));
        assert(text.indexOf('Payment mode') < text.indexOf('Receipt dish 1'));
        for(let i=1;i<=count;i++)assert(text.includes('Receipt dish '+i),'Missing dish '+i);
        assert.match(text,/Thank You For Visiting OZKAFE ANASSA!/);assert(text.includes('TOTAL'));assert(text.includes((count*105).toFixed(2)));
        assert(!text.includes('Print Receipt'));assert(!text.includes('Kitchen Order History'));
        await page.emulateMedia({media:'screen'});
      }
      await page.getByRole('button',{name:'Close Receipt',exact:true}).click();
    }
  }finally{await browser.close();}
});

test('Android direct and preview printing hand off identical raster receipts', {timeout:90000}, async () => {
  const browser = await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  try {
    const ctx = await browser.newContext({baseURL,userAgent:'Mozilla/5.0 (Linux; Android 13) Chrome/120 Mobile', viewport:{width:360,height:640}});
    assert((await ctx.request.post('/api/kitchen/auth',{data:{email:'tanishaseal20@gmail.com',password:'fixture-staff-password'}})).ok());
    const response = await ctx.request.post('/api/orders',{data:{
      action:'kitchen_custom_order', specialInstructions:'Payment method: UPI', customerName:'Bluetooth Test',
      items:[{id:'test-tea',name:'চা',quantity:2,price:50}], subtotal:100,taxAmount:5,total:105,isPaid:true,
    }});
    assert(response.ok(),await response.text());
    const {order} = await response.json();
    const page = await ctx.newPage();
    await page.goto('/kitchen');
    await page.getByRole('button',{name:/Order History/}).click();
    const row = page.locator('tr').filter({hasText:order.orderNumber});
    await row.getByRole('button',{name:'Print Bill',exact:true}).click();
    const handoff = page.getByRole('link',{name:'Print Receipt',exact:true});
    await expect(handoff).toHaveAttribute('href',/^intent:base64,/, {timeout:15000});
    await expect(page.locator('.kot-print-area .order-payment-mode')).toHaveText('Payment mode: UPI');
    const direct = await handoff.getAttribute('href');
    const bytes = Buffer.from(direct.slice(14,direct.indexOf('#')),'base64');
    const raster = [];
    let offset = 2, rows = 0;
    while (bytes[offset] === 29) {
      assert.deepEqual([...bytes.subarray(offset,offset+5)], [29,118,48,0,72]);
      const height = bytes.readUInt16LE(offset+6);
      raster.push(bytes.subarray(offset + 8, offset + 8 + height * 72));
      rows += height;
      offset += 8 + height * 72;
    }
    const footer = 'Thank You For Visiting OZKAFE ANASSA!';
    await expect(page.locator('[data-receipt-footer-text]')).toHaveText(footer);
    assert.equal(bytes.subarray(offset).toString('latin1'),
      '\x1ba\x01\x1bE\x01' + footer + '\n\x1bE\x00\x1ba\x00\x1bJ\x90');
    assert(rows > 200);
    assert(bytes.subarray(10,offset).some(x=>x===255));
    // Inspect the actual monochrome data passed to RawBT, independent of the preview.
    const bits = Buffer.concat(raster);
    const pixels = Buffer.alloc(rows * 576);
    for (let i = 0; i < pixels.length; i++) pixels[i] = bits[i >> 3] & (128 >> (i % 8)) ? 0 : 255;
    const [top, bottom] = await page.locator('.receipt-payment .order-payment-mode').evaluate(line => {
      const receipt = line.closest('.kot-print-area').getBoundingClientRect();
      const bounds = line.getBoundingClientRect();
      return [bounds.top, bounds.bottom].map(y => Math.round((y - receipt.top) * 576 / receipt.width));
    });
    assert(pixels.subarray(top * 576, bottom * 576).filter(pixel => !pixel).length > 150, 'Thermal payment line is blank');
    await require('sharp')(pixels,{raw:{width:576,height:rows,channels:1}}).png().toFile('scratch/rawbt-payment.png');
    await page.getByRole('button',{name:'Close Receipt'}).click();
    await row.getByRole('button',{name:'View Bill',exact:true}).click();
    await expect(page.getByText(/Posiflow paper settings|Set up Bluetooth receipt printing/)).toHaveCount(0);
    await expect(handoff).toHaveAttribute('href',direct,{timeout:15000});
  } finally { await browser.close(); }
});
