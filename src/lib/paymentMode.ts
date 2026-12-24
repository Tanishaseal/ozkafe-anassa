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

// Older test payments can be resolved on a later poll. Refresh an open
// receipt only when its payment changes, to avoid rebuilding RawBT every poll.
export function refreshReceiptPayment(receipt: Order | null, orders: Order[]) {
  if (!receipt) return null;
  const next = orders.find(order => order.id === receipt.id);
  if (!next || next.total !== receipt.total || next.isDeleted) return receipt;
  const foundMethod = next.gatewayMethod && next.settledBy === receipt.settledBy &&
    next.gatewayMethod !== receipt.gatewayMethod;
  if (!foundMethod && !(next.isPaid && !receipt.isPaid)) return receipt;
  return next;
}
