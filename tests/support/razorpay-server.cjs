// Local-only gateway contract fixture. No real credentials or network payments.
const http=require('node:http');
const {randomUUID,createHmac}=require('node:crypto');
const orders=new Map(),payments=new Map(),refunds=new Map();
http.createServer(async(req,res)=>{
  res.setHeader('Access-Control-Allow-Origin','*');
  res.setHeader('Access-Control-Allow-Headers','content-type');
  if(req.method==='OPTIONS'){res.end();return;}
  res.setHeader('Content-Type','application/json');
  try {
    let raw='';for await(const chunk of req)raw+=chunk;
    const body=raw?JSON.parse(raw):{};
    const path=req.url;
    if(path==='/health'){res.end('{}');return;}
    if(path==='/orders'&&req.method==='POST'){
      const order={...body,id:'order_'+randomUUID().replaceAll('-','')};orders.set(order.id,order);res.end(JSON.stringify(order));return;
    }
    if(path==='/test/pay'){
      const order=orders.get(body.order_id);if(!order)throw Error('Unknown gateway order');
      const id='pay_'+order.id.slice(6);
      const payment={id,order_id:order.id,amount:order.amount,currency:'INR',status:body.status||'captured',captured:body.status?body.status==='captured':true,amount_refunded:0,...body.overrides};
      payments.set(id,payment);
      const signature=createHmac('sha256','test-key-secret').update(order.id+'|'+id).digest('hex');
      res.end(JSON.stringify({razorpay_payment_id:id,razorpay_order_id:order.id,razorpay_signature:signature}));return;
    }
    const match=path.match(/^\/payments\/([^/]+)(?:\/(capture|refund))?$/);
    if(match){
      const payment=payments.get(match[1]);if(!payment)throw Error('Unknown payment');
      if(match[2]==='capture'){payment.status='captured';payment.captured=true;}
      if(match[2]==='refund'){
        const key=req.headers['x-refund-idempotency'];if(!key)throw Error('Missing refund idempotency');
        if(!refunds.has(key)){refunds.set(key,{id:'rfnd_'+randomUUID(),amount:body.amount});payment.amount_refunded=body.amount;}
        res.end(JSON.stringify(refunds.get(key)));return;
      }
      res.end(JSON.stringify(payment));return;
    }
    throw Error('Unknown fixture path '+path);
  }catch(error){res.statusCode=400;res.end(JSON.stringify({error:error.message}));}
}).listen(3201,'127.0.0.1',()=>console.log('Razorpay fixture ready on 3201'));
