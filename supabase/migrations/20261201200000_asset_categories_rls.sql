-- NB-942: row level security on asset_categories.
--
-- asset_categories is the seeded reference table (supabase/seed.sql) and was
-- the one public table created without RLS. With Supabase's default grants the
-- browser key could insert, update, delete and truncate its rows.
--
-- Every reader in the app runs as a signed-in user, so:
--   - authenticated keeps SELECT, through one read-all policy;
--   - anon loses every privilege on the table;
--   - authenticated loses every write privilege. TRUNCATE is not governed by
--     RLS, so the REVOKE, not the missing write policy, is what closes it.
-- Nothing changes for service_role or the table owner; seeding runs as the
-- owner and bypasses RLS.

ALTER TABLE public.asset_categories ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Authenticated users can read asset categories"
  ON public.asset_categories
  FOR SELECT
  TO authenticated
  USING (true);

REVOKE ALL ON public.asset_categories FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.asset_categories FROM authenticated;
