import { createHmac, timingSafeEqual } from 'crypto';

export function razorpayConfig() {
  const keyId = process.env.RAZORPAY_KEY_ID || '';
  const secret = process.env.RAZORPAY_KEY_SECRET || '';
  if (!keyId.startsWith('rzp_test_') || !secret) throw new Error('Razorpay test payments are not configured. Please contact the café.');
  return { keyId, secret };
}

export function validPaymentSignature(message: string, signature: unknown, secret: string): boolean {
  if (typeof signature !== 'string' || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = createHmac('sha256', secret).update(message).digest();
  return timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}

export async function razorpayRequest<T>(path: string, body?: object, extraHeaders?: Record<string, string>): Promise<T> {
  const { keyId, secret } = razorpayConfig();
  // Test fixture override is allowed only outside Vercel, on loopback.
  const testUrl = process.env.RAZORPAY_TEST_API_URL;
  const base = !process.env.VERCEL && testUrl && /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(testUrl)
    ? testUrl : 'https://api.razorpay.com/v1';
  const response = await fetch(base + path, {
    method: body ? 'POST' : 'GET', cache: 'no-store',
    headers: { Authorization: 'Basic ' + Buffer.from(keyId + ':' + secret).toString('base64'), 'Content-Type': 'application/json', ...extraHeaders },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error('Payment service could not confirm this request. Please retry; do not make a second payment.');
  return response.json();
}
