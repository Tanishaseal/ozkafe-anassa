import type { Order } from './types';

/** Use recorded evidence only; older/manual bills may not have a payment method. */
export function paymentModeLabel(order: Pick<Order, 'specialInstructions' | 'settledBy'>): string {
  if (order.settledBy?.startsWith('Razorpay TEST')) return 'Online — Razorpay (Test)';
  if (order.specialInstructions?.split('\n').some(line => line.trim() === 'Payment method: Cash')) return 'Cash';
  return 'Not recorded';
}
