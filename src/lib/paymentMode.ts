import type { Order } from './types';

export function liveCashOrder(order: Order) {
  return paymentModeLabel(order) === 'Cash' && !order.printedAt && !order.isDeleted &&
    order.status !== 'served' && order.status !== 'cancelled';
}

export function cashPending(order: Order) {
  return !order.isPaid && !order.isDeleted && order.status !== 'cancelled' &&
    (liveCashOrder(order) || (order.printedBeforeCashPayment && paymentModeLabel(order) === 'Cash'));
}

/** Use recorded evidence only; older/manual bills may not have a payment method. */
export function paymentModeLabel(order: Pick<Order, 'specialInstructions' | 'settledBy' | 'gatewayMethod'>): string {
  if (order.settledBy?.startsWith('Razorpay TEST')) return order.gatewayMethod ? order.gatewayMethod + ' (Test)' : 'Online — Razorpay (Test)';
  const recorded = order.specialInstructions?.match(/^Payment method: (Cash|UPI|Card)\s*$/m);
  if (recorded) return recorded[1];
  return 'Not recorded';
}

export function livePaymentLabel(order: Order) {
  const mode = paymentModeLabel(order);
  const status = order.isPaid ? ' · Paid' : mode === 'Cash' ? ' · Payment pending' : '';
  return 'Payment mode: ' + mode + status;
}

export function receiptPaymentLabel(order: Pick<Order, 'specialInstructions' | 'settledBy' | 'gatewayMethod' | 'isPaid'>) {
  if (order.settledBy?.startsWith('Razorpay TEST')) return 'TEST PAYMENT · PAID';
  if (paymentModeLabel(order) === 'Cash') return order.isPaid ? 'CASH · PAID' : 'CASH';
  return order.isPaid ? 'PAID' : paymentModeLabel(order);
}
