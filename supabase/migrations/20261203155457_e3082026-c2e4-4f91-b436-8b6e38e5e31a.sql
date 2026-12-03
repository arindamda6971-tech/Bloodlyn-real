CREATE TABLE public.order_service_ratings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  order_id uuid NOT NULL UNIQUE REFERENCES public.orders(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  rating smallint NOT NULL,
  review text,
  CONSTRAINT order_service_ratings_range CHECK (rating BETWEEN 1 AND 5),
  CONSTRAINT order_service_ratings_review_len CHECK (review IS NULL OR char_length(review) <= 500)
);

GRANT SELECT, INSERT ON public.order_service_ratings TO authenticated;
GRANT ALL ON public.order_service_ratings TO service_role;

ALTER TABLE public.order_service_ratings ENABLE ROW LEVEL SECURITY;

-- True only when the order belongs to that patient, so a rating can never be attached
-- to somebody else's booking. It answers yes or no and reveals nothing about the order.
CREATE OR REPLACE FUNCTION public.order_belongs_to_user(_order_id uuid, _user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.orders o WHERE o.id = _order_id AND o.user_id = _user_id);
$$;

REVOKE ALL ON FUNCTION public.order_belongs_to_user(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.order_belongs_to_user(uuid, uuid) TO authenticated, service_role;

DROP POLICY IF EXISTS "Patients rate their own orders" ON public.order_service_ratings;
CREATE POLICY "Patients rate their own orders"
  ON public.order_service_ratings FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()) AND public.order_belongs_to_user(order_id, user_id));

DROP POLICY IF EXISTS "Patients read their own ratings" ON public.order_service_ratings;
CREATE POLICY "Patients read their own ratings"
  ON public.order_service_ratings FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));