import { NextResponse } from 'next/server';
import { validPaymentSignature } from '@/lib/razorpay';
import { finalizePayment, PaymentCheckout } from '@/lib/paymentCheckout';
import { supabaseServer } from '@/lib/supabaseServer';

export async function POST(request: Request) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({error:'Webhook not configured'},{status:503});
  const raw = await request.text();
  if (!validPaymentSignature(raw, request.headers.get('x-razorpay-signature'), secret)) return NextResponse.json({error:'Invalid signature'},{status:400});
  try {
    const event = JSON.parse(raw);
    if (!['payment.captured','order.paid','payment.authorized'].includes(event.event)) return NextResponse.json({received:true});
    const payment = event.payload?.payment?.entity;
    if (!payment?.id || !payment?.order_id) return NextResponse.json({error:'Missing payment'},{status:400});
    if (!supabaseServer) throw new Error('Database unavailable');
    const {data,error} = await supabaseServer.from('payment_checkouts').select('*').eq('razorpay_order_id',payment.order_id).maybeSingle();
    if (error) throw error;
    // Retry unmatched callbacks: they can race the Orders API database write.
    if (!data) return NextResponse.json({error:'Checkout not yet recorded'},{status:503});
    await finalizePayment(data as PaymentCheckout,payment.id);
    return NextResponse.json({received:true});
  } catch {
    // Razorpay retries non-2xx responses; never acknowledge an unpersisted payment.
    return NextResponse.json({error:'Payment reconciliation pending'},{status:503});
  }
}
