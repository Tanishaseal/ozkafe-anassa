import type { MenuItem } from './types';

export const MAX_ITEM_QUANTITY = 10;

export const roundMoney = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

export function menuPrice(item: MenuItem, size?: string): number {
  const multiplier = item.sizePriceMultiplier?.[size || item.sizes[0]] ?? 1;
  return Number((item.price * multiplier).toFixed(2));
}

export function billTotals(items: { price: number; quantity: number }[], gstPercent: number, discountPercent = 0) {
  if (!Number.isFinite(discountPercent) || discountPercent < 0 || discountPercent > 100) {
    throw new RangeError('Discount must be between 0 and 100 percent.');
  }
  if (!Number.isFinite(gstPercent) || gstPercent < 0 || items.some(item => !Number.isFinite(item.price) || item.price < 0 || !Number.isInteger(item.quantity) || item.quantity < 1)) {
    throw new Error('Invalid bill amounts.');
  }
  return subtotalTotals(items.reduce((sum, item) => sum + item.price * item.quantity, 0), gstPercent, discountPercent);
}

function subtotalTotals(amount: number, gstPercent: number, discountPercent: number) {

  // Compute tax once on the entire bill in paise, then split that saved tax for printing.
  const subtotal = Math.round(amount * 100);
  const percent = roundMoney(discountPercent);
  const discount = Math.round(subtotal * Math.round(percent * 100) / 10000);
  const taxable = subtotal - discount;
  const tax = Math.round(taxable * gstPercent / 100);
  return {
    subtotal: subtotal / 100, discountPercent: percent, discountAmount: discount / 100,
    taxableAmount: taxable / 100, taxAmount: tax / 100, total: (taxable + tax) / 100,
  };
}

export function splitGst(taxAmount: number) {
  const paise = Math.round(taxAmount * 100);
  const central = Math.ceil(paise / 2);
  return { cgst: central / 100, sgst: (paise - central) / 100 };
}

export function manualBillAmounts(items: {price: number; quantity: number}[], gstPercent: number,
  quote: {subtotal?: number; taxAmount?: number; total?: number}) {
  if (!Array.isArray(items) || !items.length) return null;
  try {
    const { subtotal, taxAmount, total } = billTotals(items, gstPercent);
    const amounts = { subtotal, taxAmount, total };
    for (const key of ['subtotal', 'taxAmount', 'total'] as const) {
      if (quote[key] !== undefined && quote[key] !== amounts[key]) return null;
    }
    return amounts;
  } catch {
    return null;
  }
}

export function menuTotals(subtotal: number, settings: { gstPercent?: number }) {
  const gstPercent = settings.gstPercent ?? 5;
  return { ...subtotalTotals(subtotal, gstPercent, 0), gstPercent };
}

export function customBillTotals(items: { price: number; quantity: number }[], gstPercent: number) {
  return { ...billTotals(items, gstPercent), gstPercent };
}
