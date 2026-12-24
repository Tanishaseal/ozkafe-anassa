import { paymentModeLabel } from '@/lib/paymentMode';
import type { Order } from '@/lib/types';

export function OrderPaymentMode({ order }: { order: Order }) {
  return (
    <div className="order-payment-mode">
      Payment mode: <strong>{paymentModeLabel(order)}</strong>
    </div>
  );
}

export function ReceiptPayment({ order }: { order: Order }) {
  return (
    <div className="receipt-payment">
      <OrderPaymentMode order={order} />
      {order.isPaid && <strong>PAID</strong>}
    </div>
  );
}

export function CounterPaymentChoice({ value, onChange }: {
  value: 'Cash' | 'UPI' | '';
  onChange: (method: 'Cash' | 'UPI') => void;
}) {
  return (
    <fieldset className="kds-custom-payment">
      <legend>Payment method</legend>
      <div>
        {(['Cash', 'UPI'] as const).map(method => (
          <label key={method}>
            <input type="radio" required name="customBillPaymentMethod" value={method}
              checked={value === method} onChange={() => onChange(method)} />
            {method}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
