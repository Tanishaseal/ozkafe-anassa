import type { Order } from './types';
import { paymentModeLabel } from './paymentMode';
import { roundMoney } from './pricing';

const rawbtPackage = 'ru.a402d.rawbtprinter';
export const rawbtStore = 'https://play.google.com/store/apps/details?id=' + rawbtPackage;

export function thermalReceiptIntent(order: Order, gstPercent: number) {
  const money = (amount: number) => amount.toFixed(2);
  const tax = order.taxAmount ?? 0;
  const cgst = roundMoney(tax / 2);
  const subtotal = order.subtotal || order.items.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const date = new Date(order.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour12: true });
  const lines = ['OZKAFE ANASSA', 'Order: ' + order.orderNumber, date,
    order.settledBy?.startsWith('Razorpay TEST') ? 'TEST PAYMENT - PAID' : order.isPaid ? 'PAID' : 'UNPAID',
    'Payment: ' + paymentModeLabel(order), 'Amounts in INR', '--------------------------------'];
  for (const item of order.items) {
    lines.push(item.selectedSize && item.selectedSize !== 'Regular' ? item.name + ' (' + item.selectedSize + ')' : item.name);
    lines.push(item.quantity + ' x ' + money(item.price) + ' = ' + money(item.quantity * item.price));
  }
  lines.push('--------------------------------', 'Subtotal: ' + money(subtotal));
  if (order.discountPercent) lines.push('Discount ' + order.discountPercent + '%: -' + money(roundMoney(subtotal * order.discountPercent / 100)));
  lines.push('CGST ' + gstPercent / 2 + '%: ' + money(cgst), 'SGST ' + gstPercent / 2 + '%: ' + money(roundMoney(tax - cgst)),
    'Total GST: ' + money(tax), 'TOTAL INR ' + money(order.total), 'Thank you for visiting OZKAFE!');

  // Most 58 mm receipt printers start in a single-byte code page. Strip control
  // bytes from item descriptions before adding the printer's own commands.
  const printable = lines.map(line => line.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[–—]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
    .replace(/[\s\p{Cc}]/gu, ' ')).join('\n');
  // Use the native printer driver for scripts outside the printer's text font.
  if (/[^\x20-\x7e\n]/.test(printable)) return null;
  const data = btoa('\x1b@' + printable + '\n\n\n');
  return 'intent:base64,' + data + '#Intent;scheme=rawbt;package=' + rawbtPackage +
    ';S.browser_fallback_url=' + encodeURIComponent(rawbtStore) + ';end;';
}
