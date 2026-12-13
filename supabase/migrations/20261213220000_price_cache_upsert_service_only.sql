-- NB-1051: the price-cache upsert RPCs become service-role only.
--
-- upsert_crypto_price_cache and upsert_metal_price_cache are SECURITY DEFINER
-- (they bypass RLS on the cache tables). Supabase's default privileges grant
-- EXECUTE on new functions directly to anon/authenticated/service_role, and
-- Postgres grants it to PUBLIC, so anyone holding the browser key could set
-- any cached price. Revoke from PUBLIC, anon and authenticated explicitly
-- (PUBLIC alone is not enough) and keep service_role, which the server-only
-- admin client (src/lib/supabase-admin.ts) uses for the cache writes.
REVOKE EXECUTE ON FUNCTION public.upsert_crypto_price_cache(text, text, numeric) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.upsert_metal_price_cache(text, text, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_crypto_price_cache(text, text, numeric) TO service_role;
GRANT EXECUTE ON FUNCTION public.upsert_metal_price_cache(text, text, numeric) TO service_role;
