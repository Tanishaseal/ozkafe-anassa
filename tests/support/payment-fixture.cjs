// Existing workflow tests exercise paid customer orders through the same verify
// endpoint as checkout. Raw security tests opt out via TEST_RAW_PAYMENTS=1.
const pw=require('@playwright/test');
const originalNewContext=pw.request.newContext.bind(pw.request);
function adaptRequest(ctx){
  if(ctx.__paymentFixture)return ctx;ctx.__paymentFixture=true;
  const post=ctx.post.bind(ctx);
  ctx.post=async(url,options)=>{
    const result=await post(url,options);
    if(url!=='/api/orders'||!result.ok())return result;
    const data=await result.json();if(!data.checkout)return result;
    const proof=await(await fetch('http://127.0.0.1:3201/test/pay',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({order_id:data.checkout.orderId})})).json();
    return post('/api/payments/verify',{headers:options?.headers,data:{checkoutId:data.checkout.id,...proof}});
  };return ctx;
}
if(!process.env.TEST_RAW_PAYMENTS){pw.request.newContext=async options=>{
  if(!/^http:\/\/(localhost|127\.0\.0\.1):/.test(options?.baseURL||''))throw Error('Payment fixture is local-only');
  return adaptRequest(await originalNewContext(options));
};}
const script=`window.Razorpay=class {constructor(options){this.options=options;} on(){} open(){window.testCheckoutPaise=this.options.amount;fetch('http://127.0.0.1:3201/test/pay',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({order_id:this.options.order_id,overrides:{method:'upi'}})}).then(r=>r.json()).then(proof=>this.options.handler(proof));}};`;
async function adaptBrowserContext(context){
  if(context.__paymentFixture)return;context.__paymentFixture=true;
  if(!process.env.TEST_RAW_PAYMENTS)adaptRequest(context.request);
  await context.route('https://checkout.razorpay.com/v1/checkout.js',route=>route.fulfill({contentType:'application/javascript',body:script}));
}
const launch=pw.chromium.launch.bind(pw.chromium);
pw.chromium.launch=async options=>{
  const browser=await launch(options);
  const newContext=browser.newContext.bind(browser),newPage=browser.newPage.bind(browser);
  browser.newContext=async options=>{const context=await newContext(options);await adaptBrowserContext(context);return context;};
  browser.newPage=async options=>{const page=await newPage(options);await adaptBrowserContext(page.context());return page;};
  return browser;
};
