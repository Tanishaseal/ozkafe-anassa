const {test}=require('node:test'),assert=require('node:assert/strict');
const {createHmac}=require('node:crypto');
const {request}=require('@playwright/test');
const baseURL=process.env.TEST_BASE_URL||'http://localhost:3101';
if(!baseURL.startsWith('http://localhost:'))throw Error('Local only');
const json=async r=>{assert(r.ok(),await r.text());return r.json();};
const pay=async(orderId,extra={})=>{
  const response=await fetch('http://127.0.0.1:3201/test/pay',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({order_id:orderId,...extra})});
  assert(response.ok);return response.json();
};
test('Payments: optional flat, server pricing, forgery, isolation, webhook recovery, retries and stock refund',async()=>{
  const guest=await request.newContext({baseURL,extraHTTPHeaders:{'x-forwarded-for':'127.0.0.91'}});
  const other=await request.newContext({baseURL});
  const admin=await request.newContext({baseURL});
  try {
    await json(await guest.get('/api/tables?table=Takeaway'));
    await json(await admin.post('/api/admin/auth',{data:{email:'tanishaseal20@gmail.com',password:'fixture-staff-password'}}));
    await json(await admin.patch('/api/settings',{data:{orderCooldownSeconds:0,geofencingEnabled:false,isOpen:true}}));
    const audit=await json(await admin.get('/api/audit-logs'));
    assert(audit.logs.some(log=>log.action==='SETTINGS_UPDATED'&&log.details.includes('tanishaseal20@gmail.com')));
    const manual=(await json(await admin.post('/api/orders',{data:{action:'kitchen_custom_order',tableNumber:'Takeaway',customerName:'Manual Cash',customerPhone:'9999999910',items:[{id:'hc-3',name:'Americano',quantity:1,price:109}],subtotal:109,taxAmount:5.45,total:114.45,isPaid:false}}))).order;
    const collected=(await json(await admin.patch('/api/orders',{data:{id:manual.id,action:'settle_bill'}}))).order;
    assert.equal(collected.isPaid,true);assert.match(collected.specialInstructions,/Payment method: Cash/);
    await json(await admin.delete('/api/orders?id='+manual.id+'&permanent=true'));
    const payload={tableNumber:'Takeaway',customerName:'Payment Test',customerPhone:'9999999991',customerFlat:'',items:[{id:'hc-3',quantity:1,price:1}],total:1,idempotencyKey:crypto.randomUUID()};
    const menu=await json(await guest.get('/api/menu'));
    for (const paymentMethod of ['cash','online']) {
      const overLimit=await guest.post('/api/orders',{data:{...payload,paymentMethod,items:[{id:'hc-3',quantity:1},{id:'hc-3',quantity:10}]}});
      assert.equal(overLimit.status(),400);
      assert.match((await overLimit.json()).error,/up to 10/);
    }
    const cashPayload={...payload,paymentMethod:'cash',isPaid:true,idempotencyKey:crypto.randomUUID()};
    assert.equal(menu.settings.christmasOfferEnabled, false);
    const stale=await guest.post('/api/orders',{data:{...cashPayload,quotedTotal:103.01,quotedDiscountPercent:10}});
    assert.equal(stale.status(),409);
    const cash=(await json(await guest.post('/api/orders',{data:cashPayload}))).order;
    assert.equal(cash.discountPercent,0);assert.equal(cash.taxAmount,5.45);assert.equal(cash.isPaid,false);assert.equal(cash.total,114.45);
    assert.match(cash.specialInstructions,/Payment method: Cash/);
    const retry=(await json(await guest.post('/api/orders',{data:cashPayload}))).order;
    assert.equal(retry.id,cash.id);
    assert.equal((await json(await guest.get('/api/menu'))).items.find(i=>i.id==='hc-3').stock,menu.items.find(i=>i.id==='hc-3').stock-1);
    await json(await admin.delete('/api/orders?id='+cash.id+'&permanent=true'));
    await json(await admin.patch('/api/menu',{data:{id:'hc-3',stock:menu.items.find(i=>i.id==='hc-3').stock,isAvailable:true}}));
    const before=menu.items.find(i=>i.id==='hc-3').stock;
    const {checkout}=await json(await guest.post('/api/orders',{data:payload}));
    assert.equal(checkout.amount,11445);
    assert.equal((await json(await guest.get('/api/menu'))).items.find(i=>i.id==='hc-3').stock,before);
    assert(!(await json(await admin.get('/api/orders?status=active'))).some(o=>o.id===checkout.id));
    assert.equal((await json(await guest.post('/api/orders',{data:payload}))).checkout.orderId,checkout.orderId);
    // Even a signed response for an incomplete UPI attempt must not reach the kitchen.
    const active = async () => (await json(await admin.get('/api/orders?status=active'))).filter(o=>o.id===checkout.id);
    for (const status of ['created', 'failed']) {
      const incomplete=await pay(checkout.orderId,{status,overrides:{method:'upi'}});
      assert.equal((await guest.post('/api/payments/verify',{data:{checkoutId:checkout.id,...incomplete}})).status(),409);
      assert.equal((await active()).length,0);
      assert.equal((await guest.get('/api/orders?id='+checkout.id)).status(),404);
    }
    const proof=await pay(checkout.orderId,{overrides:{method:'upi'}});
    assert.equal((await other.post('/api/payments/verify',{data:{checkoutId:checkout.id,...proof}})).status(),404);
    assert.equal((await guest.post('/api/payments/verify',{data:{checkoutId:checkout.id,...proof,razorpay_signature:'0'.repeat(64)}})).status(),400);
    const body={checkoutId:checkout.id,...proof};
    const confirmations=await Promise.all([guest.post('/api/payments/verify',{data:body}),guest.post('/api/payments/verify',{data:body})]);
    const saved=await Promise.all(confirmations.map(json));
    const visible=await active();
    assert.equal(visible.length,1);
    assert.equal(visible[0].gatewayMethod,'UPI');
    assert.equal(visible[0].isPaid,true);
    assert.doesNotMatch(visible[0].specialInstructions || '',/GATEWAY_METHOD/);
    assert.equal(saved[0].order.id,saved[1].order.id);assert.equal(saved[0].order.isPaid,true);assert.equal(saved[0].order.total,114.45);
    assert.equal((await json(await guest.get('/api/menu'))).items.find(i=>i.id==='hc-3').stock,before-1);
    assert.equal((await json(await admin.get('/api/orders?all=true'))).filter(o=>o.id===checkout.id).length,1);
    // Captured webhook recovers orders even if checkout's browser never returns.
    const second=(await json(await guest.post('/api/orders',{data:{...payload,idempotencyKey:crypto.randomUUID()}}))).checkout;
    const secondProof=await pay(second.orderId,{status:'authorized',overrides:{method:'upi'}});
    const raw=JSON.stringify({event:'payment.authorized',payload:{payment:{entity:{id:secondProof.razorpay_payment_id,order_id:second.orderId}}}});
    const headers={'Content-Type':'application/json','x-razorpay-signature':createHmac('sha256','test-webhook-secret').update(raw).digest('hex')};
    assert.equal((await guest.post('/api/payments/webhook',{headers:{...headers,'x-razorpay-signature':'bad'},data:raw})).status(),400);
    await json(await guest.post('/api/payments/webhook',{headers,data:raw}));
    await json(await guest.post('/api/payments/webhook',{headers,data:raw}));
    assert.equal((await json(await guest.get('/api/orders?id='+second.id))).isPaid,true);
    assert.equal((await json(await guest.get('/api/orders?id='+second.id))).gatewayMethod,'UPI');
    // The online option can also return a different verified payment method.
    const bank=(await json(await guest.post('/api/orders',{data:{...payload,idempotencyKey:crypto.randomUUID()}}))).checkout;
    const bankProof=await pay(bank.orderId,{overrides:{method:'netbanking'}});
    await json(await guest.post('/api/payments/verify',{data:{checkoutId:bank.id,...bankProof}}));
    const bankOrder=(await json(await admin.get('/api/orders?status=active'))).find(o=>o.id===bank.id);
    assert.equal(bankOrder.gatewayMethod,'Net banking');
    assert.doesNotMatch(bankOrder.specialInstructions || '',/GATEWAY_METHOD/);
    // Simulate an older confirmed UPI ticket with no stored method. Staff can
    // see the verified mode, without modifying the original order or amount.
    const oldTicketUrl='http://127.0.0.1:3200/rest/v1/orders?id=eq.'+second.id;
    assert((await fetch(oldTicketUrl,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({special_instructions:''})})).ok);
    const recovered=(await json(await admin.get('/api/orders?status=active'))).find(o=>o.id===second.id);
    assert.equal(recovered.gatewayMethod,'UPI');
    assert.equal(recovered.total,114.45);
    assert.equal((await (await fetch(oldTicketUrl)).json())[0].special_instructions,'');
    assert((await fetch(oldTicketUrl,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({total:1})})).ok);
    const mismatch=(await json(await admin.get('/api/orders?status=active'))).find(o=>o.id===second.id);
    assert.equal(mismatch.gatewayMethod,undefined);
    // A payment cannot buy a different amount, even with a valid checkout signature.
    const third=(await json(await guest.post('/api/orders',{data:{...payload,idempotencyKey:crypto.randomUUID()}}))).checkout;
    const wrong=await pay(third.orderId,{overrides:{amount:1}});
    assert.equal((await guest.post('/api/payments/verify',{data:{checkoutId:third.id,...wrong}})).status(),409);
    assert.equal((await guest.get('/api/orders?id='+third.id)).status(),404);
    // Stock can change while checkout is open: refund exactly once, never oversell.
    const fourth=(await json(await guest.post('/api/orders',{data:{...payload,idempotencyKey:crypto.randomUUID()}}))).checkout;
    await json(await admin.patch('/api/menu',{data:{id:'hc-3',stock:0}}));
    const finalProof=await pay(fourth.orderId);
    for(let i=0;i<2;i++){
      const r=await guest.post('/api/payments/verify',{data:{checkoutId:fourth.id,...finalProof}});
      assert.equal(r.status(),409);assert.match((await r.json()).error,/refund/);
    }
    assert.equal((await guest.get('/api/orders?id='+fourth.id)).status(),404);
    await json(await admin.patch('/api/menu',{data:{id:'hc-3',stock:before,isAvailable:true}}));
    for(const id of [checkout.id,second.id,bank.id])await json(await admin.delete('/api/orders?id='+id+'&permanent=true'));
  }finally{await guest.dispose();await other.dispose();await admin.dispose();}
});
