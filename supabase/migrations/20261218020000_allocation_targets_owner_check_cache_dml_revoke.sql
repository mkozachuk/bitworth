-- NB-1055: F9 (DB half) owner check on allocation_targets, and DML revoke on
-- the price caches.
--
-- 1. allocation_targets: the policy "Users own their allocation targets"
--    (20260624120000) checked only user_id on write, so a signed-in user could
--    insert or update a target of their own that points at another user's asset
--    or card. WITH CHECK now also requires the asset and the card to belong to
--    auth.uid(). USING is not restated and stays auth.uid() = user_id.
--    WITH CHECK only applies to rows written from now on: existing rows are not
--    re-validated. restore_backup is SECURITY DEFINER and writes as the table
--    owner, so RLS (and this check) does not apply to it.
--
-- 2. crypto_price_cache / metal_price_cache: Supabase's default privileges grant
--    the API roles ALL on new public tables. The only writers are the SECURITY
--    DEFINER upsert_*_price_cache functions, so anon and authenticated lose
--    INSERT, UPDATE, DELETE and TRUNCATE (TRUNCATE is not governed by RLS).
--    SELECT and the read policies stay; service_role is unchanged.

BEGIN;

ALTER POLICY "Users own their allocation targets" ON public.allocation_targets
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.assets a
      WHERE a.id = allocation_targets.asset_id AND a.user_id = auth.uid()
    )
    AND EXISTS (
      SELECT 1 FROM public.allocation_cards c
      WHERE c.id = allocation_targets.card_id AND c.user_id = auth.uid()
    )
  );

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.crypto_price_cache, public.metal_price_cache
  FROM PUBLIC, anon, authenticated;

COMMIT;

-- Rollback:
--   BEGIN;
--   ALTER POLICY "Users own their allocation targets" ON public.allocation_targets
--     WITH CHECK (auth.uid() = user_id);
--   GRANT INSERT, UPDATE, DELETE, TRUNCATE ON public.crypto_price_cache, public.metal_price_cache
--     TO anon, authenticated;
--   COMMIT;
