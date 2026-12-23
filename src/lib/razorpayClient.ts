import type { Order } from './types';
interface Checkout { id: string; keyId: string; orderId: string; amount: number; currency: string; }
interface Proof { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string; }
interface Confirmation { order: Order; sessionId?: string; }
type RazorpayConstructor = new (options: Record<string, unknown>) => { open(): void; on(event: string, handler: () => void): void };
let scriptLoading: Promise<void> | null = null;
function loadCheckout(): Promise<void> {
  if ((window as unknown as { Razorpay?: RazorpayConstructor }).Razorpay) return Promise.resolve();
  if (scriptLoading) return scriptLoading;
  scriptLoading = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js'; script.async = true;
    const timer = setTimeout(() => { script.remove(); reject(new Error('Payment checkout could not load. Please retry.')); }, 20000);
    script.onload = () => { clearTimeout(timer); resolve(); };
    script.onerror = () => { clearTimeout(timer); script.remove(); reject(new Error('Payment checkout could not load. Check your connection.')); };
    document.head.appendChild(script);
  }).catch(error => { scriptLoading = null; throw error; });
  return scriptLoading;
}
export async function payWithRazorpay(checkout: Checkout, customer: {name: string; phone: string}): Promise<Confirmation> {
  if (!checkout.keyId?.startsWith('rzp_test_')) {
    throw new Error('Only test payments are enabled. Please choose cash.');
  }
  const storageKey = 'anassa_payment_' + checkout.id;
  const verify = async (proof: Proof): Promise<Confirmation> => {
    const response = await fetch('/api/payments/verify', { method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({checkoutId:checkout.id,...proof}), signal: AbortSignal.timeout(60000) });
    const result = await response.json();
    if (!response.ok || !result.order) throw new Error(result.error || 'Payment confirmation pending. Retry without paying again.');
    localStorage.removeItem(storageKey);
    return result;
  };
  const saved = localStorage.getItem(storageKey);
  if (saved) return verify(JSON.parse(saved));
  await loadCheckout();
  return new Promise((resolve, reject) => {
    const Razorpay = (window as unknown as {Razorpay:RazorpayConstructor}).Razorpay;
    let verifying = false;
    const instance = new Razorpay({
      key: checkout.keyId, order_id: checkout.orderId, amount: checkout.amount, currency: checkout.currency,
      name: 'OZKAFE · ANASSA', description: 'Test payment for your café order',
      prefill: {name:customer.name,contact:customer.phone}, theme: {color:'#B95316'},
      handler: (proof: Proof) => {
        verifying = true;
        try { localStorage.setItem(storageKey,JSON.stringify(proof)); } catch { /* Webhook can still recover the payment. */ }
        void verify(proof).then(resolve,reject);
      },
      modal: {ondismiss: () => {if (!verifying) reject(new Error('Payment closed. Your cart is saved; no order has been sent.'));}},
    });
    instance.open();
  });
}
