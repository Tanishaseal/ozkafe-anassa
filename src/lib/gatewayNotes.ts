import type { Order } from './types';

// The existing payment RPC copies special_instructions into the order atomically.
// Only the server adds this marker, using the method fetched from Razorpay.
export function gatewayNotes(notes: string, method?: Order['gatewayMethod']) {
  const clean = notes.replace(/\[GATEWAY_METHOD:[^\]]*\]/g, '').trim();
  return method ? ('[GATEWAY_METHOD:' + method + ']\n' + clean).trim() : clean;
}

export function readGatewayMethod(notes: string): Order['gatewayMethod'] {
  const method = notes.match(/^\[GATEWAY_METHOD:(UPI|Card|Net banking)\]/)?.[1];
  return method === 'UPI' || method === 'Card' || method === 'Net banking' ? method : undefined;
}
