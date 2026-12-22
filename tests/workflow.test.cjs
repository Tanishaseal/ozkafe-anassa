const { test } = require('node:test');
const assert = require('node:assert/strict');
const { request, chromium, expect } = require('@playwright/test');
const baseURL = process.env.TEST_BASE_URL || 'http://localhost:3100';
if (!/^http:\/\/(localhost|127\.0\.0\.1):/.test(baseURL)) throw Error('These mutation tests are local-only.');
const json = async response => { assert.ok(response.ok(), `${response.status()} ${await response.text()}`); return response.json(); };

test('API workflow: authorization, isolation, status, settlement, receipt, menu, tables and settings', async () => {
  const admin = await request.newContext({ baseURL });
  const guest = await request.newContext({ baseURL });
  const other = await request.newContext({ baseURL });
  try {
    assert.equal((await guest.get('/api/admin')).status(), 401);
    assert.equal((await guest.post('/api/auth/otp', { data: { action: 'clear_all_users' } })).status(), 410);
    assert.equal((await guest.post('/api/auth/otp', { data: { action: 'set_master_pin', userId: 'user_tanisha', newPin: '6789' } })).status(), 410);
    assert.equal((await guest.get('/api/supabase-proxy/rest/v1/orders')).status(), 401);
    await json(await admin.post('/api/admin/auth', { data: { email: 'tanishaseal20@gmail.com', password:'fixture-staff-password' } }));
    await json(await admin.patch('/api/settings', { data: { geofencingEnabled: false, orderCooldownSeconds: 0, isOpen: true } }));
    const menu = await json(await guest.get('/api/menu')); assert.equal(menu.items.length, 82);
    for (const endpoint of ['/api/admin?action=manual_order', '/api/orders']) {
      const payload = { action: 'kitchen_custom_order', items: [{ id: 'hc-3', name: 'Americano', price: 109, quantity: 1 }], subtotal: 109, taxAmount: 5.45, total: 114.45 };
      for (const createdAt of [Date.now() + 86400000, 'invalid-date']) {
        assert.equal((await admin.post(endpoint, { data: { ...payload, createdAt } })).status(), 400);
      }
      for (const createdAt of [Date.now() - 86400000, Date.now() - 1000]) {
        const result = await json(await admin.post(endpoint, { data: { ...payload, createdAt } }));
        assert.equal(result.order.createdAt, createdAt);
        assert.equal(result.order.customerPhone, '');
        await json(await admin.delete('/api/orders?id=' + result.order.id + '&permanent=true'));
      }
    }
    assert.ok(menu.categories.some(c => c.id === 'staff' && c.title === 'Staff'));
    assert.deepEqual(menu.items.filter(i => i.categoryId === 'staff').map(i => [i.name, i.price]), [['Black Tea',4.75],['Black Ginger Tea',9.5],['Milk Tea',9.5],['Black Coffee',14.25],['Milk Coffee',19],['Milk Coffee Small',9.5]]);
    const session = await json(await guest.get('/api/tables?table=Takeaway'));
    await json(await other.get('/api/tables?table=Takeaway'));
    const key = crypto.randomUUID();
    const payload = { tableNumber: 'Takeaway', sessionId: session.sessionId, customerName: 'API Test', customerPhone: '9999999999', customerFlat: '14B',
      items: [{ id: 'hc-1', quantity: 1, price: 1 }], idempotencyKey: key };
    const stale = await guest.post('/api/orders', { data: {...payload, quotedTotal:1} });
    assert.equal(stale.status(),409);
    const created = await json(await guest.post('/api/orders', { data: payload }));
    const id = created.order.id;
    for (const email of ['mamonix109@gmail.com', 'primerolexyt704@gmail.com']) {
      const staff = await request.newContext({baseURL});
      try {
        await json(await staff.post('/api/admin/auth', {data:{email,password:'fixture-kitchen-password'}}));
        if (email === 'mamonix109@gmail.com') {
          const browser = await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
          try {
            const page = await browser.newPage({baseURL, storageState:await staff.storageState()});
            const notices = [];
            page.on('dialog', async dialog => {
              notices.push(dialog.message());
              await dialog.dismiss();
            });
            await page.goto('/admin');
            await page.getByTitle('Live Orders & Kanban').click();
            const row = page.locator('tr').filter({hasText:created.order.orderNumber}).first();
            await row.getByTitle('Delete Order by Admin').click();
            await row.getByTitle('Edit Order and Receipt').click();
            await page.getByTitle('Remove item',{exact:true}).first().click();
            await expect(page.getByTitle('Decrease quantity',{exact:true}).first()).toBeDisabled();
            assert.deepEqual(notices, ['Only owners can delete orders.', 'Only owners can remove ordered items.']);
          } finally { await browser.close(); }
        }
        for (const suffix of ['', '&permanent=true']) {
          assert.equal((await staff.delete('/api/orders?id=' + id + suffix)).status(), 403);
        }
        assert.equal((await staff.post('/api/admin?action=delete_order',{data:{orderId:id}})).status(),403);
        assert.equal((await staff.delete('/api/admin?id=' + id)).status(),401);
        for (const updates of [{isDeleted:true}, {status:'cancelled'}, {items:[]}, {items:null},
          {items:[{...created.order.items[0],id:'replacement'}]}, {items:[{...created.order.items[0],quantity:0}]}]) {
          assert.equal((await staff.post('/api/admin?action=edit_order',{data:{orderId:id,updates}})).status(),403);
          assert.equal((await staff.patch('/api/orders',{data:{id,action:'edit_receipt',updates}})).status(),403);
        }
        await staff.delete('/api/admin/auth');
        await json(await staff.post('/api/kitchen/auth',{data:{email,password:'fixture-kitchen-password'}}));
        assert.equal((await staff.patch('/api/orders',{data:{id,status:'cancelled'}})).status(),403);
        assert.equal((await staff.patch('/api/orders',{data:{id,action:'edit_receipt',updates:{items:[]}}})).status(),403);
      } finally { await staff.dispose(); }
    }
    const unchanged = await json(await guest.get('/api/orders?id=' + id));
    assert.deepEqual(unchanged.items, created.order.items);
    assert.equal(unchanged.status, created.order.status);
    const staffOrder = (await json(await guest.post('/api/orders', { data: { ...payload, items: [{ id: 'staff-black-tea', quantity: 1 }], idempotencyKey: crypto.randomUUID() } }))).order;
    assert.equal(staffOrder.items[0].name, 'Black Tea'); assert.equal(staffOrder.subtotal, 4.75);
    assert.equal(staffOrder.total, 4.48);
    assert.deepEqual(await json(await admin.get('/api/orders?table=Takeaway')), []);
    await json(await admin.get('/api/tables?table=Takeaway'));
    const tracker = await admin.get('/api/orders?table=Takeaway');
    assert.deepEqual(await json(tracker), []);
    assert.match(tracker.headers()['cache-control'], /no-store/);
    assert.ok((await json(await guest.get('/api/orders?table=Takeaway'))).some(o => o.id === created.order.id));
    assert.ok((await json(await admin.get('/api/orders?status=active'))).some(order => order.id === staffOrder.id && order.items[0].id === 'staff-black-tea'));
    assert.ok((await json(await admin.get('/api/orders?all=true'))).some(order => order.id === staffOrder.id && order.subtotal === 4.75));
    await json(await admin.delete('/api/orders?id=' + staffOrder.id));

    assert.equal(created.order.total, 84.11);
    for (const discountPercent of [-1, 101, '20', null]) {
      assert.equal((await admin.patch('/api/orders', { data: { id: created.order.id, action: 'edit_receipt', updates: { discountPercent } } })).status(), 400);
    }
    const discounted = await json(await admin.patch('/api/orders', { data: { id: created.order.id, action: 'edit_receipt', updates: { discountPercent: 20, total: 1, taxAmount: 0 } } }));
    assert.equal(discounted.order.subtotal, 89); assert.equal(discounted.order.taxAmount, 3.56); assert.equal(discounted.order.total, 74.76);
    const free = await json(await admin.patch('/api/orders', { data: { id: created.order.id, action: 'edit_receipt', updates: { discountPercent: 100 } } }));
    assert.equal(free.order.taxAmount, 0); assert.equal(free.order.total, 0);
    await json(await admin.post('/api/admin?action=edit_order', { data: { orderId: created.order.id, updates: { items: [{ id: 'hc-1', name: 'Espresso', quantity: 2, price: 89 }], total: 186.9 } } }));
    const adminEdited = await json(await guest.get('/api/orders?id=' + created.order.id));
    assert.equal(adminEdited.discountPercent, 100); assert.equal(adminEdited.total, 0);
    await json(await admin.patch('/api/orders', { data: { id: created.order.id, action: 'edit_receipt', updates: { discountPercent: 0 } } }));

    assert.equal((await json(await guest.post('/api/orders', { data: payload }))).order.id, created.order.id);
    assert.deepEqual(await json(await other.get('/api/orders?table=Takeaway&phone=9999999999&session=' + session.sessionId)), []);
    assert.equal((await other.get('/api/orders?id=' + created.order.id)).status(), 404);
    for (const status of ['preparing', 'ready', 'served']) {
      await json(await admin.patch('/api/orders', { data: { id: created.order.id, status } }));
      assert.equal((await json(await guest.get('/api/orders?id=' + created.order.id))).status, status);
    }
    await json(await admin.patch('/api/orders', { data: { id: created.order.id, action: 'settle_bill', staffName: 'Test Staff' } }));
    const paid = await json(await guest.get('/api/orders?id=' + created.order.id)); assert.equal(paid.isPaid, true); assert.ok(paid.paidAt);
    await json(await admin.patch('/api/orders', { data: { id: created.order.id, action: 'edit_receipt', updates: { customerName: 'Edited Test' } } }));
    assert.equal((await json(await guest.get('/api/orders?id=' + created.order.id))).isPaid, true);
    await json(await admin.delete('/api/orders?id=' + created.order.id));
    const cancelled = (await json(await guest.get('/api/orders?table=Takeaway'))).find(o => o.id === created.order.id);
    assert.equal(cancelled.status, 'cancelled'); assert.equal(cancelled.isDeleted, true);
    assert.equal((await admin.delete('/api/orders?id=missing-order')).status(), 404);
    assert.equal((await admin.post('/api/admin?action=delete_order', { data: { orderId: 'missing-order' } })).status(), 404);
    assert.equal((await admin.delete('/api/admin?action=delete_order')).status(), 400);
    assert.equal((await guest.delete('/api/orders?id=' + created.order.id)).status(), 401);
    await json(await admin.delete('/api/orders?id=' + created.order.id + '&permanent=true'));
    assert.equal((await guest.get('/api/orders?id=' + created.order.id)).status(), 404);
    const added = await json(await admin.post('/api/menu', { data: { name: 'Test Dish', categoryId: 'hot-coffee', category: 'Hot Coffee', price: 10, stock: 2 } }));
    await json(await admin.patch('/api/menu', { data: { id: added.item.id, price: 12, stock: 1 } }));
    assert.equal((await json(await guest.get('/api/menu'))).items.find(i => i.id === added.item.id).price, 12);
    await json(await admin.delete('/api/menu?id=' + added.item.id));
    assert.equal((await json(await guest.get('/api/menu'))).items.length, 82);
    await json(await admin.post('/api/tables', { data: { numTables: 3 } }));
    await json(await admin.post('/api/tables', { data: { numTables: 1 } }));
    assert.equal((await json(await admin.get('/api/tables'))).length, 2);
    assert.equal((await guest.get('/api/tables?table=not-a-table')).status(), 200);
    assert.equal((await json(await guest.get('/api/tables?table=not-a-table'))).valid, false);
    assert.equal((await other.get('/api/tables?table=1')).status(), 403);
    const tableOne = (await json(await admin.get('/api/tables'))).find(t => t.tableNumber === 1);
    await json(await other.get('/api/tables?table=1&key=' + encodeURIComponent(tableOne.secretKey)));
    await json(await other.get('/api/tables?table=1')); // Cleansed QR URL can reload.
    const stats = await json(await admin.get('/api/admin')); assert.ok(stats.inventory.length); assert.ok(stats.staff.length);
    await json(await admin.post('/api/admin?action=update_staff', { data: { id: stats.staff[0].id, status: 'break' } }));
    assert.equal((await json(await admin.get('/api/admin'))).staff[0].status, 'break');
    const profile = await json(await admin.patch('/api/auth/profile', { data: { name: 'Tanisha Seal' } })); assert.equal(profile.user.masterPin, undefined);
    assert.equal((await admin.patch('/api/auth/profile', { data: { currentPin: '1234', newPin: '6789' } })).status(),400);
    assert.equal((await guest.post('/api/admin/auth', { data: { email: 'tanishaseal20@gmail.com', password:'incorrect' } })).status(), 401);
  } finally { await admin.dispose(); await guest.dispose(); await other.dispose(); }
});
