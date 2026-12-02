import { NextResponse } from 'next/server';
import { getTableSessionFromRequest } from '@/lib/auth';
import { checkoutResult, finalizePayment, getCheckout } from '@/lib/paymentCheckout';
import { razorpayConfig, validPaymentSignature } from '@/lib/razorpay';
import { checkRateLimit, getClientIdentifier } from '@/lib/rateLimit';

export async function POST(request: Request) {
  if (!checkRateLimit(getClientIdentifier(request, 'payment_verify'), 30, 60000).allowed) return NextResponse.json({error:'Please wait before verifying again.'},{status:429});
  try {
    const body = await request.json();
    if (typeof body.checkoutId !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.checkoutId)) return NextResponse.json({error:'Invalid checkout'},{status:400});
    const checkout = await getCheckout(body.checkoutId);
    if (!checkout || getTableSessionFromRequest(request, String(checkout.payload.table_number))?.sessionId !== checkout.session_id) return NextResponse.json({error:'Checkout not found'},{status:404});
    if (body.razorpay_order_id !== checkout.razorpay_order_id || typeof body.razorpay_payment_id !== 'string' ||
      !validPaymentSignature(checkout.razorpay_order_id + '|' + body.razorpay_payment_id, body.razorpay_signature, razorpayConfig().secret)) {
      return NextResponse.json({error:'Invalid payment signature'},{status:400});
    }
    const complete = await finalizePayment(checkout, body.razorpay_payment_id);
    const result = await checkoutResult(complete);
    if (!result) return NextResponse.json({error:'Payment is still pending'},{status:409});
    // Payment credentials and private table keys never reach the customer.
    const { tableKey: _tableKey, customerLat: _lat, customerLng: _lng, ...order } = result.order;
    return NextResponse.json({...result,order});
  } catch (error) {
    return NextResponse.json({error:error instanceof Error ? error.message : 'Payment verification failed. Please retry without paying again.'},{status:409});
  }
}
