import { gatewayNotes } from './gatewayNotes';
import type { Order } from './types';
import { randomUUID } from 'crypto';
import { isDeepStrictEqual } from 'util';
import { supabaseServer } from './supabaseServer';
import { razorpayConfig, razorpayRequest } from './razorpay';
import { addAuditLog, broadcastOrder, getOrderById } from './store';
import { invalidateCache } from './cache';

export interface PaymentCheckout {
  id: string; session_id: string; idempotency_key: string; payload: Record<string, unknown>;
  amount: number; razorpay_order_id: string | null; razorpay_payment_id: string | null;
  state: 'pending' | 'fulfilled' | 'refund_pending' | 'refund_requested';
  order_id: string | null; refund_id: string | null;
}
interface GatewayPayment { method?: string; id: string; order_id: string; amount: number; currency: string; status: string; captured: boolean; amount_refunded: number; }
function database() {
  if (!supabaseServer) throw new Error('Payments require the configured database.');
  return supabaseServer;
}
export async function getCheckout(id: string): Promise<PaymentCheckout | null> {
  const { data, error } = await database().from('payment_checkouts').select('*').eq('id', id).maybeSingle();
  if (error) throw new Error('Payment database is not ready. Please contact the café.');
  return data;
}
export async function checkoutResult(checkout: PaymentCheckout) {
  if (checkout.state === 'fulfilled' && checkout.order_id) {
    const order = await getOrderById(checkout.order_id);
    if (!order) throw new Error('Your payment is saved; the order is being recovered. Please retry.');
    return { success: true as const, order, sessionId: checkout.session_id };
  }
  if (checkout.state === 'refund_requested') throw new Error('This item sold out during payment. A full test refund has been requested. Please refresh the menu before ordering again.');
  if (checkout.state === 'refund_pending') throw new Error('This item sold out during payment. Your payment is saved and a refund is pending. Please contact the café.');
  return null;
}
export async function beginPaymentCheckout(payload: Record<string, unknown>) {
  const { keyId } = razorpayConfig();
  if (!process.env.RAZORPAY_WEBHOOK_SECRET) throw new Error('Payment recovery is not configured. Please contact the café.');
  const db = database();
  const snapshot = JSON.parse(JSON.stringify(payload));
  snapshot.special_instructions = gatewayNotes(snapshot.special_instructions || '');
  const amount = Math.round(Number(snapshot.total) * 100);
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('Payment amount must be greater than zero.');
  const id = randomUUID();
  const { error: insertError } = await db.from('payment_checkouts').insert({
    id, session_id: snapshot.session_id, idempotency_key: snapshot.idempotency_key, payload: snapshot, amount,
  });
  if (insertError && insertError.code !== '23505') throw new Error('Payment database is not ready. Please contact the café.');
  const { data, error } = await db.from('payment_checkouts').select('*').eq('idempotency_key', snapshot.idempotency_key).single();
  if (error || !data) throw new Error('Could not save checkout. Please retry.');
  let checkout: PaymentCheckout = data;
  // Retries compare the original cart, ignoring only server-added verification metadata.
  const original = { ...checkout.payload, special_instructions: gatewayNotes(String(checkout.payload.special_instructions ?? '')) };
  if (checkout.session_id !== snapshot.session_id || !isDeepStrictEqual(original, snapshot)) throw new Error('Checkout contents changed. Please refresh your cart before paying.');
  const complete = await checkoutResult(checkout);
  if (complete) return complete;
  if (!checkout.razorpay_order_id) {
    const gatewayOrder = await razorpayRequest<{id:string; amount:number; currency:string}>('/orders', {
      amount, currency: 'INR', receipt: checkout.id,
      notes: { checkout_id: checkout.id, application: 'anassa-test' },
    });
    if (gatewayOrder.amount !== amount || gatewayOrder.currency !== 'INR') throw new Error('Payment amount mismatch.');
    const { error: saveError } = await db.from('payment_checkouts').update({ razorpay_order_id: gatewayOrder.id }).eq('id', checkout.id).is('razorpay_order_id', null);
    if (saveError) throw new Error('Could not save payment reference. Please retry.');
    checkout = (await getCheckout(checkout.id))!;
  }
  return { success: true as const, checkout: { id: checkout.id, keyId, orderId: checkout.razorpay_order_id!, amount: checkout.amount, currency: 'INR' as const } };
}

function gatewayMethod(method: GatewayPayment['method']): Order['gatewayMethod'] {
  switch (method) {
    case 'upi': return 'UPI';
    case 'card': return 'Card';
    case 'netbanking': return 'Net banking';
  }
}

// Older test orders predate the gateway method marker. This is a read-only
// lookup, never a checkout retry, capture or change to the original bill.
async function lookupMethod(orderId: string, paymentId: string, amount: number) {
  const { data: checkout, error } = await database().from('payment_checkouts')
    .select('state,amount,razorpay_order_id,razorpay_payment_id').eq('order_id', orderId).maybeSingle();
  if (error || checkout?.state !== 'fulfilled' || checkout.amount !== amount ||
      checkout.razorpay_payment_id !== paymentId || !checkout.razorpay_order_id) return;
  const payment = await razorpayRequest<GatewayPayment>('/payments/' + paymentId);
  if (payment.id === paymentId && payment.order_id === checkout.razorpay_order_id &&
      payment.amount === amount && payment.currency === 'INR' && payment.captured &&
      payment.status === 'captured' && payment.amount_refunded === 0) {
    return gatewayMethod(payment.method);
  }
}

// Share in-flight lookups between staff and subsequent five-second board polls.
// Only the method is cached, never the gateway response or customer details.
const methodCache = new Map<string, { expires: number; result: ReturnType<typeof lookupMethod> }>();
let activeLookups = 0;
export function legacyPaymentMethod(order: Order) {
  if (order.gatewayMethod || !order.isPaid || order.isDeleted || order.status === 'cancelled') return;
  const paymentId = order.settledBy?.match(/^Razorpay TEST · (pay_[a-zA-Z0-9]+)$/)?.[1];
  if (!paymentId) return;
  const amount = Math.round(order.total * 100);
  const key = [order.id, paymentId, amount].join(':');
  const cached = methodCache.get(key);
  if (cached && cached.expires > Date.now()) return cached.result;
  if (activeLookups >= 8) return;
  if (methodCache.size >= 128) methodCache.delete(methodCache.keys().next().value!);
  activeLookups++;
  const result = lookupMethod(order.id, paymentId, amount).catch(() => undefined).finally(() => { activeLookups--; });
  const entry = { result, expires: Date.now() + 60_000 };
  methodCache.set(key, entry);
  result.then(method => { if (method) entry.expires = Date.now() + 86_400_000; });
  return result;
}

export async function finalizePayment(checkout: PaymentCheckout, paymentId: string) {
  if (checkout.razorpay_payment_id && checkout.razorpay_payment_id !== paymentId) throw new Error('Payment does not match this checkout.');
  if (checkout.state === 'fulfilled' || checkout.state === 'refund_requested') return checkout;
  async function fetchPayment() {
    const payment = await razorpayRequest<GatewayPayment>('/payments/' + encodeURIComponent(paymentId));
    if (payment.id !== paymentId || payment.order_id !== checkout.razorpay_order_id ||
        payment.amount !== checkout.amount || payment.currency !== 'INR') {
      throw new Error('Payment does not match this checkout.');
    }
    return payment;
  }
  let payment = await fetchPayment();
  if (payment.status === 'authorized') {
    try { await razorpayRequest('/payments/' + encodeURIComponent(paymentId) + '/capture', { amount: checkout.amount, currency: 'INR' }); }
    catch { /* A concurrent webhook or automatic capture may have won. Fetch the authoritative state. */ }
    payment = await fetchPayment();
  }
  if ((payment.status !== 'captured' || !payment.captured) && !(checkout.state === 'refund_pending' && payment.status === 'refunded')) throw new Error('Payment is not yet captured. Please retry verification without paying again.');
  if (payment.amount_refunded > 0 && checkout.state === 'pending') throw new Error('This payment has already been refunded.');
  if (checkout.state === 'pending') {
    const method = gatewayMethod(payment.method);
    const special_instructions = gatewayNotes(String(checkout.payload.special_instructions ?? ''), method);
    // Bind the verified method and payment together before the RPC publishes the order.
    // A racing callback may already have done this. The RPC checks the payment ID under lock.
    const { error: saveError } = await database().from('payment_checkouts')
      .update({ payload: { ...checkout.payload, special_instructions }, razorpay_payment_id: paymentId })
      .eq('id', checkout.id).eq('state', 'pending').is('razorpay_payment_id', null);
    if (saveError) throw new Error('Payment confirmation pending. Retry verification without paying again.');
  }
  const { data, error } = await database().rpc('complete_payment_checkout', { checkout_id: checkout.id, payment_id: paymentId });
  if (error) throw new Error('Payment received; order confirmation is pending. Please retry verification without paying again.');
  const completed: PaymentCheckout = data;
  if (completed.state === 'refund_pending') {
    const refund = await razorpayRequest<{id:string}>('/payments/' + encodeURIComponent(paymentId) + '/refund',
      { amount: completed.amount, speed: 'normal', notes: { reason: 'Item sold out during checkout' } },
      { 'X-Refund-Idempotency': completed.id });
    const { error: refundError } = await database().from('payment_checkouts').update({ state: 'refund_requested', refund_id: refund.id }).eq('id', completed.id);
    if (refundError) throw new Error('Refund confirmation pending. Please retry verification.');
    completed.state = 'refund_requested';
    await addAuditLog({ actor: 'system', action: 'PAYMENT_REFUND_REQUESTED', details: `Test checkout ${completed.id}, payment ${paymentId}, refund ${refund.id}` });
  }
  invalidateCache('orders'); invalidateCache('menu');
  if (completed.order_id) {
    const order = await getOrderById(completed.order_id);
    if (order) broadcastOrder(order);
  }
  return completed;
}
