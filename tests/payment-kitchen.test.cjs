const {test}=require('node:test'),assert=require('node:assert/strict');
const {chromium,expect}=require('@playwright/test');
const baseURL=process.env.TEST_BASE_URL||'http://localhost:3101';
if(!baseURL.startsWith('http://localhost:'))throw Error('Local-only test');
for (const cash of [false, true]) test(`Customer ${cash ? 'orders cash' : 'pays online'}; print tracking and admin payment sync`,{timeout:90000},async()=>{
  const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  try {
    const guest=await browser.newContext({baseURL,viewport:{width:390,height:844}});
    await guest.addInitScript(()=>localStorage.setItem('anassa_guest_profile',JSON.stringify({name:'Paid Guest',phone:'9999999923',flat:''})));
    const customer=await guest.newPage();await customer.goto('/');
    await customer.getByRole('button',{name:'Close Christmas offer'}).click();
    await customer.getByPlaceholder('Search coffees, bites & desserts...').fill('Corn');
    await customer.locator('.main-menu-search-result-item').filter({hasText:'Corn & Cheese Sandwich'}).click();
    await customer.locator('footer.action-bar button.btn-solid').click();
    await customer.locator('button.header-btn-right').click();
    await expect(customer.locator('.sheet-footer button.btn-solid')).toContainText('PAY NOW (TEST)');
    if(cash) await customer.getByLabel('Cash', {exact:true}).check();
    const response=customer.waitForResponse(r=>r.url().endsWith(cash ? '/api/orders' : '/api/payments/verify')&&r.request().method()==='POST');
    await customer.locator('.sheet-footer button.btn-solid').click();
    const verified=await response;assert(verified.ok(),await verified.text());
    const order=(await verified.json()).order;assert.equal(order.isPaid,!cash);assert.equal(order.items[0].id,'fb-1');assert(!order.customerFlat);
    await expect(customer.locator('.bottom-sheet')).not.toContainText(/unsettled|unpaid/i);
    if (!cash) await expect(customer.locator('.bottom-sheet')).toContainText('Paid');
    await expect(customer.locator('.bottom-sheet')).toContainText(cash ? 'Payment mode: Cash' : 'Payment mode: Online');
    const staff=await browser.newContext({baseURL});
    assert((await staff.request.post('/api/admin/auth',{data:{email:'tanishaseal20@gmail.com',password:'fixture-staff-password'}})).ok());
    assert((await staff.request.post('/api/kitchen/auth',{data:{email:'tanishaseal20@gmail.com',password:'fixture-staff-password'}})).ok());
    await staff.addInitScript(()=>{window.__printCalls=0;window.print=()=>{window.__printCalls++;};});
    const kitchen=await staff.newPage();await kitchen.goto('/kitchen');
    const card=kitchen.locator('.kds-order-card').filter({hasText:order.orderNumber});
    await expect(card).toBeVisible();
    await expect(kitchen.locator('.kds-column')).toHaveCount(1);
    await expect(card.getByRole('button')).toHaveCount(3);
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
    await expect(discount).not.toBeChecked();
    await discount.check();
    await expect(custom).toContainText('Christmas discount (10%):');
    if (!cash) await discount.uncheck();
    const mode = cash ? 'Cash' : 'UPI';
    await custom.getByRole('radio',{name:mode}).check();
    const saved = kitchen.waitForResponse(r => r.url().endsWith('/api/orders') && r.request().method() === 'POST');
    await custom.getByRole('button',{name:/Record Bill/}).click();
    const result = await saved;
    assert(result.ok(),await result.text());
    const manual = (await result.json()).order;
    assert.equal(manual.isPaid,true);
    const round = value => Math.round((value + Number.EPSILON) * 100) / 100;
    const taxable = round(manual.subtotal - (cash ? round(manual.subtotal * 0.1) : 0));
    assert.equal(manual.discountPercent, cash ? 10 : 0);
    assert.equal(manual.taxAmount, round(taxable * 0.05));
    assert.equal(manual.total, round(taxable + manual.taxAmount));
    const persisted = await (await staff.request.get('http://localhost:3102/api/orders?id='+manual.id)).json();
    assert.equal(persisted.discountPercent, manual.discountPercent);
    assert.equal(persisted.total, manual.total);
    const manualRow = kitchen.locator('tr').filter({hasText:manual.orderNumber});
    await expect(manualRow).toContainText('Payment mode: ' + mode);
    await manualRow.getByRole('button',{name:'View Bill',exact:true}).click();
    await expect(kitchen.locator('.kot-print-area')).toContainText('Payment mode: ' + mode);
    await kitchen.getByRole('button',{name:'Close Receipt'}).click();
    await kitchen.getByRole('button',{name:/Live KDS Board/}).click();
    for(const [width,height] of [[390,844],[844,390],[1440,900]]){
      await kitchen.setViewportSize({width,height});
      await card.getByRole('button',{name:'View Bill',exact:true}).click();
      await expect(kitchen.locator('.kot-print-area')).toContainText(cash ? 'Payment mode: Cash' : 'Payment mode: Online');
      if (cash) {
        await expect(kitchen.locator('.kot-print-area').getByText('CASH',{exact:true})).toBeVisible();
        await expect(kitchen.locator('.kot-print-area')).not.toContainText('UNPAID');
      }
      await expect(kitchen.getByRole('button',{name:'Edit Receipt',exact:true})).toHaveCount(0);
      await expect(kitchen.getByRole('button',{name:'Print Receipt',exact:true})).toBeVisible();
      const previousPrints = await kitchen.evaluate(()=>window.__printCalls);
      await kitchen.getByRole('button',{name:'Print Receipt',exact:true}).click();
      await expect.poll(()=>kitchen.evaluate(()=>window.__printCalls)).toBe(previousPrints+1);
      await kitchen.getByRole('button',{name:'Close Receipt',exact:true}).click();
    }
    assert.equal(await kitchen.evaluate(()=>window.__printCalls),3);
    await card.getByRole('button',{name:'Print Bill',exact:true}).click();
    await expect.poll(()=>kitchen.evaluate(()=>window.__printCalls)).toBe(4);
    await kitchen.getByRole('button',{name:'Close Receipt',exact:true}).click();
    kitchen.on('dialog',dialog=>dialog.accept());
    await card.getByRole('button',{name:'Bill has been printed',exact:true}).click();
    await expect(card).toHaveCount(0);
    const printed=await(await staff.request.get('http://localhost:3102/api/orders?id='+order.id)).json();
    assert(printed.printedAt);assert(printed.printedBy);
    assert.equal(printed.isPaid,!cash);
    await expect(customer.locator('.timeline-step')).toHaveCount(2);
    await expect(customer.locator('.timeline-step.completed').filter({hasText:'Bill Given'})).toBeVisible({timeout:15000});
    if(cash){
      const kitchenOnly=await browser.newContext({baseURL});
      await kitchenOnly.request.post('/api/kitchen/auth',{data:{email:'tanishaseal20@gmail.com',password:'fixture-staff-password'}});
      assert.equal((await kitchenOnly.request.patch('/api/orders',{data:{id:order.id,action:'settle_bill'}})).status(),403);
      await kitchenOnly.close();
    }
    await kitchen.reload();
    await expect(kitchen.locator('.kds-column')).toHaveCount(1);
    await expect(kitchen.locator('.kds-order-card').filter({hasText:order.orderNumber})).toHaveCount(0);
    await kitchen.getByRole('button',{name:/Order History/}).click();
    await expect(kitchen.locator('tr').filter({hasText:order.orderNumber})).toContainText('Bill printed');
    await expect(kitchen.locator('tr').filter({hasText:order.orderNumber})).toContainText(cash ? 'Payment mode: Cash' : 'Payment mode: Online');
    if (cash) {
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
      await expect(last).toContainText('Payment mode: UPI');
      for (const [width,height] of [[320,568],[844,390],[1366,600]]) {
        await kitchen.setViewportSize({width,height});
        const section = kitchen.locator('.kds-section-view');
        await section.evaluate(el => el.scrollTop = 0);
        await section.hover();
        await kitchen.mouse.wheel(0,10000);
        await expect.poll(() => section.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeLessThan(2);
        await kitchen.getByRole('region',{name:'Past orders table'}).evaluate(el => el.scrollLeft = el.scrollWidth);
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
    if(cash){
      await expect(admin.getByTitle('Bill Settlement & Floor Collections')).toHaveCount(0);
      await admin.getByRole('button',{name:'Live Orders',exact:false}).first().click();
      const cashCard=admin.locator('tr').filter({hasText:order.orderNumber}).first();
      await expect(cashCard).toBeVisible();
      admin.on('dialog',dialog=>dialog.accept());
      const saved=admin.waitForResponse(r=>r.url().endsWith('/api/orders')&&r.request().method()==='PATCH');
      await cashCard.getByRole('button',{name:'Receipt',exact:true}).click();
      await admin.getByRole('button',{name:'Cash received',exact:true}).click();
      const settled=await saved;
      assert(settled.ok(),await settled.text());
      await expect(customer.locator('.bottom-sheet')).toContainText('Paid',{timeout:15000});
    }
    await kitchen.screenshot({path:'scratch/payment-kitchen.png'});
    await customer.screenshot({path:'scratch/payment-customer.png'});
  }finally{await browser.close();}
});
