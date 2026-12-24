const {test}=require('node:test'),assert=require('node:assert/strict');
const {chromium,expect}=require('@playwright/test');
const baseURL=process.env.TEST_BASE_URL||'http://localhost:3101';
if(!baseURL.startsWith('http://localhost:'))throw Error('Local-only test');
test('Kitchen-only staff collect cash before printing or later from history', {timeout:80000}, async()=>{
  const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  try {
    // Use the second test server so this login does not share the access suite's rate limit.
    const kitchen=await browser.newPage({baseURL:'http://localhost:3102',viewport:{width:390,height:844}});
    const login=await kitchen.request.post('/api/kitchen/auth',{data:{email:'mamonix109@gmail.com',password:'fixture-kitchen-password'}});
    assert(login.ok(),await login.text());
    for(const payFirst of [true,false]){
      const guest=await browser.newContext({baseURL});
      const session=await (await guest.request.get('/api/tables?table=Takeaway')).json();
      const response=await guest.request.post('/api/orders',{data:{
        tableNumber:'Takeaway',sessionId:session.sessionId,customerName:'Cash test',
        customerPhone:payFirst?'9999999921':'9999999922',paymentMethod:'cash',
        items:[{id:'hc-1',quantity:1}],
      }});
      assert(response.ok(),await response.text());
      const {order}=await response.json();
      await kitchen.goto('/kitchen');
      const card=kitchen.locator('.kds-order-card').filter({hasText:order.orderNumber});
      const paid={name:'Paid',exact:true};
      await expect(card).toContainText('Payment mode: Cash · Payment pending');
      if(payFirst){
        await card.getByRole('button',paid).click();
        await expect(card).toContainText('Payment mode: Cash · Paid');
        await expect(card.getByRole('button',paid)).toHaveCount(0);
      }
      let message;
      kitchen.once('dialog',dialog=>{message=dialog.message();return dialog.accept();});
      await card.getByRole('button',{name:'Bill has been printed'}).click();
      await expect(card).toHaveCount(0);
      assert.equal(message.includes('Continue without payment'),!payFirst);
      await kitchen.getByRole('button',{name:/Order History/}).click();
      const row=kitchen.locator('tr').filter({hasText:order.orderNumber});
      if(!payFirst)await row.getByRole('button',paid).click();
      await expect(row).toContainText('PAID');
      await expect(row.getByRole('button',paid)).toHaveCount(0);
      const saved=await (await kitchen.request.get(baseURL+'/api/orders?id='+order.id)).json();
      assert(saved.isPaid && saved.paidAt && saved.printedAt && saved.settledBy);
      assert.equal(!!saved.printedBeforeCashPayment,!payFirst);
      const repeat=await kitchen.request.patch('/api/orders',{data:{action:'mark_cash_paid',id:order.id}});
      assert.equal((await repeat.json()).order.paidAt,saved.paidAt);
      const publicBill=await (await guest.request.get('/api/orders?id='+order.id)).json();
      assert.equal(publicBill.printedBeforeCashPayment,undefined);
      await guest.close();
    }
  }finally{await browser.close();}
});
for (const cash of [false, true]) test(`Customer ${cash ? 'orders cash' : 'pays online'}; print tracking and admin payment sync`,{timeout:90000},async()=>{
  const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  try {
    const guest=await browser.newContext({baseURL,viewport:{width:390,height:844}});
    await guest.addInitScript(()=>localStorage.setItem('anassa_guest_profile',JSON.stringify({name:'Paid Guest',phone:'9999999923',flat:''})));
    const customer=await guest.newPage();await customer.goto('/');
    await customer.locator('#splash-screen').waitFor({state:'detached'});
    await customer.getByPlaceholder('Search coffees, bites & desserts...').fill('Corn');
    await customer.locator('.main-menu-search-result-item').filter({hasText:'Corn & Cheese Sandwich'}).click();
    await customer.locator('footer.action-bar button.btn-solid').click();
    await customer.locator('button.header-btn-right').click();
    await expect(customer.getByLabel('UPI / Online (Test)', {exact:true})).toBeChecked();
    await expect(customer.locator('.sheet-footer button.btn-solid')).toContainText('PAY NOW (TEST)');
    const expectedTotal = '₹135.45'; // ₹129 plus ₹6.45 GST
    await expect(customer.locator('.cart-total-price')).toHaveText(expectedTotal);
    if(cash) await customer.getByLabel('Cash', {exact:true}).check();
    await expect(customer.locator('.sheet-footer button.btn-solid')).toContainText(expectedTotal);
    const response=customer.waitForResponse(r=>r.url().endsWith(cash ? '/api/orders' : '/api/payments/verify')&&r.request().method()==='POST');
    await customer.locator('.sheet-footer button.btn-solid').click();
    const verified=await response;assert(verified.ok(),await verified.text());
    const order=(await verified.json()).order;assert.equal(order.isPaid,!cash);assert.equal(order.items[0].id,'fb-1');assert(!order.customerFlat);
    if (!cash) assert.equal(Number(await customer.evaluate(()=>window.testCheckoutPaise)),13545);
    assert.deepEqual([order.subtotal,order.taxAmount,order.total], [129,6.45,135.45]);
    await expect(customer.locator('.bottom-sheet')).toContainText(expectedTotal);
    await expect(customer.locator('.bottom-sheet')).not.toContainText(/unsettled|unpaid/i);
    if (!cash) await expect(customer.locator('.bottom-sheet')).toContainText('Paid');
    await expect(customer.locator('.bottom-sheet')).toContainText(cash ? 'Payment mode: Cash' : 'Payment mode: UPI (Test)');
    const staff=await browser.newContext({baseURL});
    for(const panel of ['admin','kitchen']){
      const login=await staff.request.post('http://localhost:3102/api/'+panel+'/auth',{data:{email:'tanishaseal20@gmail.com',password:'fixture-staff-password'}});
      assert(login.ok(),await login.text());
    }
    await staff.addInitScript(()=>{window.__printCalls=0;window.print=()=>{window.__printCalls++;window.lastReceipt=document.querySelector('.kot-print-area')?.textContent;};});
    const kitchen=await staff.newPage();await kitchen.goto('/kitchen');
    const card=kitchen.locator('.kds-order-card').filter({hasText:order.orderNumber});
    await expect(card).toBeVisible();
    await expect(card).toContainText(expectedTotal);
    const paymentMode = card.locator('.kds-payment-mode');
    await expect(paymentMode).toHaveText(cash ? 'Payment mode: Cash · Payment pending' : 'Payment mode: UPI (Test) · Paid');
    for (const [width,height] of [[320,640],[390,844],[844,390],[1440,900]]) {
      await kitchen.setViewportSize({width,height});
      await expect(paymentMode).toBeVisible();
      assert(await paymentMode.evaluate(el => {
        const mode = el.getBoundingClientRect();
        const buttons = el.parentElement.querySelector('.kds-card-actions').getBoundingClientRect();
        return mode.bottom <= buttons.top && mode.left >= 0 && mode.right <= window.innerWidth &&
          el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight;
      }), 'Payment mode should fit above the print buttons at ' + width + 'px');
    }
    await expect(kitchen.locator('.kds-column')).toHaveCount(1);
    await expect(card.getByRole('button')).toHaveCount(cash ? 4 : 3);
    await expect(card.getByRole('button',{name:'Paid',exact:true})).toHaveCount(cash ? 1 : 0);
    if (!cash) assert.equal((await staff.request.patch('/api/orders',{data:{id:order.id,action:'mark_cash_paid'}})).status(),409);
    if (cash) {
      await kitchen.locator('.kds-custom-bill-btn').click();
      const bill = kitchen.getByRole('dialog', {name: /Add Custom Bill/});
      const changeTime = bill.getByRole('button', {name: 'Change order date and time'});
      const previousTime = await changeTime.innerText();
      const editor = kitchen.getByRole('dialog', {name: 'Order date and time', exact:true});
      await changeTime.click();
      await editor.getByLabel('Hour (24h)').selectOption('11');
      await editor.getByRole('button', {name:'Cancel'}).click();
      await expect(changeTime).toHaveText(previousTime);
      await changeTime.click();
      await editor.getByLabel('Date', {exact:true}).fill('2025-12-05');
      await editor.getByLabel('Hour (24h)').selectOption('12');
      await editor.getByLabel('Minute').selectOption('09');
      await editor.getByRole('button', {name:'OK', exact:true}).click();
      await expect(changeTime).toContainText('12:09');
      await bill.getByRole('button', {name: /Add Another Dish/}).click();
      await expect(bill.getByRole('radio')).toHaveCount(2);
      await expect(bill.getByRole('radio',{name:'Cash'})).toBeChecked();
      await bill.getByRole('radio',{name:'UPI'}).check();
      for (const [width,height] of [[320,568],[844,390],[768,1024],[1440,900]]) {
        await kitchen.setViewportSize({width,height});
        await bill.evaluate(el => el.scrollTop = el.scrollHeight);
        await expect(bill.getByRole('button', {name: /Record Bill/})).toBeInViewport();
        assert(await bill.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
        await bill.evaluate(el => el.scrollTop = 0);
        await expect(bill.getByRole('heading')).toBeInViewport();
      }
      await expect(bill).not.toContainText(/unpaid|settle/i);
      await bill.getByRole('button', {name: 'Close', exact: true}).first().click();
    }
    await kitchen.locator('.kds-custom-bill-btn').click();
    const custom = kitchen.getByRole('dialog', {name:/Add Custom Bill/});
    const discount = custom.getByRole('checkbox',{name:/Apply Christmas discount/});
    await expect(discount).toHaveCount(0);
    const mode = cash ? 'Cash' : 'UPI';
    await custom.getByRole('radio',{name:mode}).check();
    const previewTotal = await custom.getByText('Total Bill',{exact:true}).locator('..').innerText();
    const saved = kitchen.waitForResponse(r => r.url().endsWith('/api/orders') && r.request().method() === 'POST');
    await custom.getByRole('button',{name:/Record Bill/}).click();
    const result = await saved;
    assert(result.ok(),await result.text());
    const manual = (await result.json()).order;
    const customTotal = '₹' + manual.total.toFixed(2);
    assert(previewTotal.includes(customTotal));
    assert.equal(manual.isPaid,true);
    const round = value => Math.round((value + Number.EPSILON) * 100) / 100;
    const taxable = manual.subtotal;
    assert.equal(manual.discountPercent ?? 0, 0);
    assert.equal(manual.taxAmount, round(taxable * 0.05));
    assert.equal(manual.total, round(taxable + manual.taxAmount));
    const persisted = await (await staff.request.get('http://localhost:3102/api/orders?id='+manual.id)).json();
    assert.equal(persisted.discountPercent ?? 0, 0);
    assert.equal(persisted.total, manual.total);
    const manualRow = kitchen.locator('tr').filter({hasText:manual.orderNumber});
    await expect(manualRow).toContainText(customTotal);
    await expect(manualRow).toContainText('Payment mode: ' + mode);
    await manualRow.getByRole('button',{name:'View Bill',exact:true}).click();
    await expect(kitchen.locator('.kot-print-area')).toContainText(customTotal);
    await expect(kitchen.locator('.kot-print-area')).toContainText('Payment mode: ' + mode);
    await kitchen.getByRole('button',{name:'Close Receipt'}).click();
    await kitchen.getByRole('button',{name:/Live KDS Board/}).click();
    for(const [width,height] of [[390,844],[844,390],[1440,900]]){
      await kitchen.setViewportSize({width,height});
      await card.getByRole('button',{name:'View Bill',exact:true}).click();
      await expect(kitchen.locator('.kot-print-area')).toContainText(cash ? 'Payment mode: Cash' : 'Payment mode: UPI (Test)');
      if (cash) {
        await expect(kitchen.locator('.receipt-payment strong').first()).toHaveText('Cash');
        await expect(kitchen.locator('.kot-print-area')).not.toContainText('UNPAID');
      }
      await expect(kitchen.getByRole('button',{name:'Edit Receipt',exact:true})).toHaveCount(0);
      await expect(kitchen.getByRole('button',{name:'Print Receipt',exact:true})).toBeVisible();
      const previousPrints = await kitchen.evaluate(()=>window.__printCalls);
      await kitchen.getByRole('button',{name:'Print Receipt',exact:true}).click();
      await expect.poll(()=>kitchen.evaluate(()=>window.__printCalls)).toBe(previousPrints+1);
      const printedText = await kitchen.evaluate(()=>window.lastReceipt);
      assert(printedText.includes(expectedTotal));
      assert(printedText.includes(cash ? 'Payment mode: Cash' : 'Payment mode: UPI (Test)'));
      await kitchen.getByRole('button',{name:'Close Receipt',exact:true}).click();
    }
    assert.equal(await kitchen.evaluate(()=>window.__printCalls),3);
    await card.getByRole('button',{name:'Print Bill',exact:true}).click();
    await expect.poll(()=>kitchen.evaluate(()=>window.__printCalls)).toBe(4);
    await kitchen.getByRole('button',{name:'Close Receipt',exact:true}).click();
    if (cash) {
      assert.equal((await guest.request.patch('/api/orders',{data:{id:order.id,action:'mark_cash_paid'}})).status(),401);
      assert.equal((await staff.request.patch('/api/orders',{data:{id:order.id,action:'mark_printed'}})).status(),409);
      let warning;
      kitchen.once('dialog',dialog=>{warning=dialog.message();return dialog.dismiss();});
      await card.getByRole('button',{name:'Bill has been printed',exact:true}).click();
      assert.match(warning,/Continue without payment/);
      await expect(card).toBeVisible();
    }
    kitchen.on('dialog',dialog=>dialog.accept());
    await card.getByRole('button',{name:'Bill has been printed',exact:true}).click();
    await expect(card).toHaveCount(0);
    const printed=await(await staff.request.get('http://localhost:3102/api/orders?id='+order.id)).json();
    assert.equal(printed.total,135.45);
    assert(printed.printedAt);assert(printed.printedBy);
    assert.equal(printed.isPaid,!cash);
    assert.equal(!!printed.printedBeforeCashPayment,cash);
    await expect(customer.locator('.timeline-step')).toHaveCount(2);
    await expect(customer.locator('.timeline-step.completed').filter({hasText:'Bill Given'})).toBeVisible({timeout:15000});
    if(cash){
      const kitchenOnly=await browser.newContext({baseURL});
      const session=await kitchenOnly.request.post('http://localhost:3102/api/kitchen/auth',{data:{email:'tanishaseal20@gmail.com',password:'fixture-staff-password'}});
      assert(session.ok(),await session.text());
      assert.equal((await kitchenOnly.request.patch('/api/orders',{data:{id:order.id,action:'settle_bill'}})).status(),403);
      await kitchenOnly.close();
    }
    await kitchen.reload();
    await expect(kitchen.locator('.kds-column')).toHaveCount(1);
    await expect(kitchen.locator('.kds-order-card').filter({hasText:order.orderNumber})).toHaveCount(0);
    await kitchen.getByRole('button',{name:/Order History/}).click();
    await expect(kitchen.locator('tr').filter({hasText:order.orderNumber})).toContainText(expectedTotal);
    await expect(kitchen.locator('tr').filter({hasText:order.orderNumber})).toContainText('Bill printed');
    await expect(kitchen.locator('tr').filter({hasText:order.orderNumber})).toContainText(cash ? 'Payment mode: Cash' : 'Payment mode: UPI (Test)');
    if (cash) {
      const pending=kitchen.locator('tr').filter({hasText:order.orderNumber});
      await expect(pending).toContainText('Payment pending');
      await expect(pending.getByRole('button',{name:'Paid',exact:true})).toBeVisible();
      const methods = ['Card', 'UPI', 'Cash'];
      const history = Array.from({length:38}, (_, i) => ({
        ...printed, id:'history-' + i, orderNumber:'history-' + i, isPaid:true,
        createdAt:printed.createdAt - (i+1)*1000,
        specialInstructions:'Payment method: ' + methods[i % methods.length],
      }));
      await kitchen.route('**/api/orders?history=true*', route => route.fulfill({json:history}));
      await kitchen.reload();
      await kitchen.getByRole('button',{name:/Order History/}).click();
      const last = kitchen.getByRole('row').filter({hasText:'history-37'});
      await expect(last.locator('td:first-child .order-payment-mode')).toHaveText('Payment mode: UPI');
      for (const [width,height] of [[320,568],[844,390],[1366,600]]) {
        await kitchen.setViewportSize({width,height});
        const section = kitchen.locator('.kds-section-view');
        await section.evaluate(el => el.scrollTop = 0);
        await section.hover();
        await kitchen.mouse.wheel(0,10000);
        await expect.poll(() => section.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeLessThan(2);
        const table = kitchen.getByRole('region',{name:'Past orders table'});
        await table.evaluate(el => el.scrollLeft = 0);
        await expect(last.locator('.order-payment-mode')).toBeInViewport();
        await table.evaluate(el => el.scrollLeft = el.scrollWidth);
        await expect(last.getByRole('button',{name:'View Bill'})).toBeInViewport();
      }
    }
    await expect(kitchen.getByRole('button',{name:/Add Custom Bill/}).first()).toBeVisible();
    const admin=await staff.newPage();await admin.goto('/admin');
    await expect(admin.locator('.admin-layout')).toBeVisible();
    await expect(admin.locator('.admin-live-feed')).toBeVisible();
    await expect(admin.locator('.admin-live-feed')).not.toContainText(order.orderNumber);
    await expect(admin.getByRole('button',{name:/Accept & Prepare|Mark Ready|Complete \/ Served/})).toHaveCount(0);
    const ledger=await(await staff.request.get('/api/orders?all=true')).json();
    assert.deepEqual(ledger.find(o=>o.id===order.id).items,order.items);
    assert.equal(ledger.find(o=>o.id===order.id).isPaid,!cash);
    assert.equal(ledger.find(o=>o.id===order.id).printedAt,printed.printedAt);
    await admin.getByRole('button',{name:'Live Orders',exact:false}).first().click();
    const adminRow=admin.locator('tr').filter({hasText:order.orderNumber}).first();
    await expect(adminRow).toContainText(expectedTotal);
    const label = cash ? 'Payment mode: Cash' : 'Payment mode: UPI (Test)';
    await expect(adminRow.locator('td:first-child .order-payment-mode')).toHaveText(label);
    await adminRow.getByRole('button',{name:'Receipt',exact:true}).click();
    await expect(admin.locator('#thermal-receipt')).toContainText(expectedTotal);
    await expect(admin.locator('#thermal-receipt .order-payment-mode')).toHaveText(label);
    await admin.emulateMedia({media:'print'});
    const file = cash ? 'scratch/admin-cash.pdf' : 'scratch/admin-upi.pdf';
    await admin.pdf({path:file,width:'80mm', height:'297mm', margin:{top:'5mm',bottom:'5mm',left:'4mm',right:'4mm'}});
    const receiptText = require('node:child_process').execFileSync('pdftotext',[file,'-'],{encoding:'utf8'}).replace(/\s+/g,' ');
    assert(receiptText.includes(label),receiptText);
    assert(receiptText.includes(order.orderNumber) && receiptText.includes('135.45'));
    assert(!receiptText.includes('Print Thermal Receipt'));
    await admin.emulateMedia({media:'screen'});
    if(cash){
      await expect(admin.getByTitle('Bill Settlement & Floor Collections')).toHaveCount(0);
      const cashCard=admin.locator('tr').filter({hasText:order.orderNumber}).first();
      await expect(cashCard).toBeVisible();
      await expect(cashCard).toContainText('Payment pending');
      admin.on('dialog',dialog=>dialog.accept());
      const saved=admin.waitForResponse(r=>r.url().endsWith('/api/orders')&&r.request().method()==='PATCH');
      await admin.getByRole('button',{name:'Cash received',exact:true}).click();
      const settled=await saved;
      assert(settled.ok(),await settled.text());
      await expect(cashCard).toContainText('PAID');
      await expect(cashCard.locator('.order-payment-mode')).toHaveText('Payment mode: Cash');
      await expect(cashCard).toContainText('Printed before payment');
      await expect(customer.locator('.bottom-sheet').getByText('Paid',{exact:true})).toHaveCount(0);
      await expect(customer.locator('.bottom-sheet')).not.toContainText(/Payment pending|Printed before payment/);
    }
    await kitchen.screenshot({path:'scratch/payment-kitchen.png'});
    await customer.screenshot({path:'scratch/payment-customer.png'});
  }finally{await browser.close();}
});

test('Admin counter bills require a method and appear paid in the ledger and Kitchen history', {timeout:90000}, async () => {
  const browser = await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  try {
    const ctx = await browser.newContext({baseURL,viewport:{width:390,height:844}});
    for (const panel of ['admin','kitchen']) {
      assert((await ctx.request.post('/api/'+panel+'/auth',{data:{email:'tanishaseal20@gmail.com',password:'fixture-staff-password'}})).ok());
    }
    const endpoint = '/api/admin?action=manual_order';
    const fixture = {items:[{id:'hc-3',name:'Americano',price:109,quantity:1}],subtotal:109,taxAmount:5.45,total:114.45};
    for (const paymentMethod of [undefined,'','Card']) {
      assert.equal((await ctx.request.post(endpoint,{data:{...fixture,paymentMethod}})).status(),400);
    }
    const admin = await ctx.newPage();
    const kitchen = await ctx.newPage();
    await admin.goto('/admin');
    for (const method of ['Cash','UPI']) {
      await admin.setViewportSize({width:1366,height:768});
      await admin.locator('.admin-quick-add-btn').click();
      await admin.getByText('+ Custom / Counter Order',{exact:true}).click();
      const modal = admin.locator('.admin-modal-box').filter({hasText:'Custom / Manual Counter Order'});
      const submit = modal.getByRole('button',{name:'Record Paid Bill'});
      await expect(submit).toBeDisabled();
      await expect(modal.locator('input[type=radio]:checked')).toHaveCount(0);
      const picker = modal.locator('.searchable-dish-picker-root');
      await picker.locator('button').first().click();
      await picker.getByText('Americano',{exact:true}).first().click();
      await admin.setViewportSize({width:320,height:640});
      await modal.getByRole('radio',{name:method,exact:true}).check();
      assert(await modal.locator('fieldset').evaluate(el => el.scrollWidth<=el.clientWidth));
      const saved = admin.waitForResponse(r=>r.url().endsWith(endpoint) && r.request().method()==='POST');
      await submit.click();
      const response = await saved;
      assert(response.ok(),await response.text());
      const {order} = await response.json();
      assert(order.isPaid && order.paidAt);
      assert.equal(order.status,'served');
      const live = await (await ctx.request.get('/api/orders?status=active')).json();
      assert(!live.some(o=>o.id===order.id));
      await admin.setViewportSize({width:1366,height:768});
      await admin.getByRole('button',{name:/Live Orders/}).first().click();
      const row = admin.locator('tr').filter({hasText:order.orderNumber});
      await expect(row.locator('.order-payment-mode')).toHaveText('Payment mode: '+method);
      await expect(row).toContainText('PAID');
      await admin.setViewportSize({width:320,height:640});
      await row.scrollIntoViewIfNeeded();
      await admin.locator('.admin-table-container').first().evaluate(el => el.scrollLeft=0);
      await expect(row.locator('.order-payment-mode')).toBeInViewport();
      await kitchen.goto('/kitchen');
      await kitchen.getByRole('button',{name:/Order History/}).click();
      const history = kitchen.locator('tr').filter({hasText:order.orderNumber});
      await expect(history.locator('.order-payment-mode')).toHaveText('Payment mode: '+method);
      await expect(history).toContainText('PAID');
      await history.getByRole('button',{name:'View Bill',exact:true}).click();
      await expect(kitchen.locator('.receipt-payment .order-payment-mode')).toHaveText('Payment mode: '+method);
      await expect(kitchen.locator('.receipt-payment')).toContainText('PAID');
    }
  } finally { await browser.close(); }
});
