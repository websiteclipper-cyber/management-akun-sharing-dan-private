ALTER TABLE public.discount_campaigns
 ADD COLUMN max_uses_per_buyer integer DEFAULT 1 CHECK (max_uses_per_buyer >= 1);

UPDATE public.discount_campaigns
SET max_uses_per_buyer = NULL
WHERE code = 'NATARU40';

CREATE INDEX orders_promo_buyer_payment_idx
 ON public.orders (discount_campaign_id, buyer_id, payment_status, created_at DESC)
 WHERE discount_campaign_id IS NOT NULL AND payment_status IN ('pending_payment', 'paid');

CREATE FUNCTION public.create_order_with_discount(p_order jsonb, p_terms jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
 requested_order public.orders%ROWTYPE := jsonb_populate_record(NULL::public.orders, p_order);
 campaign public.discount_campaigns%ROWTYPE;
 saved_order public.orders%ROWTYPE;
 placed_at timestamptz;
 paid_uses bigint;
BEGIN
 -- Serialize purchases using the same campaign until the order and quota are committed.
 SELECT * INTO campaign
 FROM public.discount_campaigns
 WHERE id = requested_order.discount_campaign_id
 FOR NO KEY UPDATE;

 placed_at := clock_timestamp();
 IF campaign.id IS NULL OR campaign.is_active IS DISTINCT FROM true
   OR NOT coalesce(placed_at BETWEEN campaign.valid_from AND campaign.valid_until, false)
   OR (campaign.product_id IS NOT NULL AND campaign.product_id IS DISTINCT FROM requested_order.product_id)
   OR campaign.min_quantity > requested_order.quantity
   OR jsonb_build_object(
    'code', campaign.code,
    'discount_type', campaign.discount_type,
    'discount_value', campaign.discount_value,
    'min_quantity', campaign.min_quantity,
    'fixed_discount_mode', campaign.fixed_discount_mode
   ) IS DISTINCT FROM p_terms
 THEN
  RETURN jsonb_build_object('status', 'terms_changed');
 END IF;

 SELECT * INTO saved_order
 FROM public.orders
 WHERE buyer_id = requested_order.buyer_id
   AND discount_campaign_id = campaign.id
   AND payment_status = 'pending_payment'
 ORDER BY created_at DESC, id DESC
 LIMIT 1;

 IF FOUND THEN
  IF saved_order.product_id = requested_order.product_id
    AND coalesce(saved_order.quantity, 1) = requested_order.quantity
  THEN
   RETURN jsonb_build_object('status', 'reused', 'order', to_jsonb(saved_order));
  END IF;
  RETURN jsonb_build_object('status', 'pending', 'order_number', saved_order.order_number);
 END IF;

 IF campaign.max_uses IS NOT NULL AND campaign.current_uses >= campaign.max_uses THEN
  RETURN jsonb_build_object('status', 'quota');
 END IF;

 IF campaign.max_uses_per_buyer IS NOT NULL THEN
  SELECT count(*) INTO paid_uses
  FROM public.orders
  WHERE buyer_id = requested_order.buyer_id
    AND discount_campaign_id = campaign.id
    AND payment_status = 'paid';

  IF paid_uses >= campaign.max_uses_per_buyer THEN
   RETURN jsonb_build_object('status', 'buyer_limit', 'limit', campaign.max_uses_per_buyer);
  END IF;
 END IF;

 INSERT INTO public.orders (
  order_number, buyer_id, product_id, quantity, unit_price, total_amount,
  payment_status, order_status, reseller_id, discount_campaign_id, discount_amount,
  client_ip, created_at, updated_at
 ) VALUES (
  requested_order.order_number, requested_order.buyer_id, requested_order.product_id,
  requested_order.quantity, requested_order.unit_price, requested_order.total_amount,
  'pending_payment', 'pending', requested_order.reseller_id, campaign.id,
  requested_order.discount_amount, requested_order.client_ip, placed_at, placed_at
 ) RETURNING * INTO saved_order;

 UPDATE public.discount_campaigns
 SET current_uses = current_uses + 1, updated_at = placed_at
 WHERE id = campaign.id;

 RETURN jsonb_build_object('status', 'created', 'order', to_jsonb(saved_order));
END;
$$;

REVOKE ALL ON FUNCTION public.create_order_with_discount(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_order_with_discount(jsonb, jsonb) TO service_role;
