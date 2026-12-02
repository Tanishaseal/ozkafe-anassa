-- Apply after the existing workflow and discount migrations.
BEGIN;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS printed_at timestamptz;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS printed_by text;
CREATE TABLE IF NOT EXISTS public.payment_checkouts (
  id uuid PRIMARY KEY,
  session_id text NOT NULL,
  idempotency_key text NOT NULL UNIQUE,
  payload jsonb NOT NULL,
  amount integer NOT NULL CHECK (amount > 0),
  razorpay_order_id text UNIQUE,
  razorpay_payment_id text UNIQUE,
  order_id text,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','fulfilled','refund_pending','refund_requested')),
  refund_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.payment_checkouts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payment_checkouts FROM anon, authenticated;
GRANT ALL ON public.payment_checkouts TO service_role;

-- Callback and webhook can race: row locking makes order/stock changes atomic.
CREATE OR REPLACE FUNCTION public.complete_payment_checkout(checkout_id uuid, payment_id text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE c public.payment_checkouts; saved jsonb; p jsonb;
BEGIN
  SELECT * INTO c FROM public.payment_checkouts WHERE id = checkout_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Checkout not found'; END IF;
  IF c.razorpay_payment_id IS NOT NULL AND c.razorpay_payment_id <> payment_id THEN
    RAISE EXCEPTION 'Checkout already linked to another payment';
  END IF;
  IF c.state <> 'pending' THEN RETURN to_jsonb(c); END IF;
  p := c.payload || jsonb_build_object('id', c.id::text, 'is_paid', true,
    'paid_at', now(), 'created_at', now(), 'status', 'received',
    'settled_by', 'Razorpay TEST · ' || payment_id,
    'idempotency_key', c.idempotency_key);
  BEGIN
    saved := public.place_order(p);
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'Insufficient stock for item %' THEN RAISE; END IF;
    -- Do not oversell or publish an unfulfillable order. The signed callback/
    -- webhook requests an idempotent refund and retries on transient failures.
    UPDATE public.payment_checkouts SET state = 'refund_pending', razorpay_payment_id = payment_id
      WHERE id = c.id RETURNING * INTO c;
    RETURN to_jsonb(c);
  END;
  UPDATE public.payment_checkouts SET state = 'fulfilled', order_id = saved->>'id',
    razorpay_payment_id = payment_id WHERE id = c.id RETURNING * INTO c;
  RETURN to_jsonb(c);
END;
$$;
REVOKE ALL ON FUNCTION public.complete_payment_checkout(uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_payment_checkout(uuid,text) TO service_role;
COMMIT;
