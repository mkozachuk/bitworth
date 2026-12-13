import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { SUPABASE_URL, SUPABASE_SECRET_KEY } from "astro:env/server";

// Server-only Supabase client on the service role (NB-1051). It bypasses RLS
// and is the only caller allowed to execute the price-cache upsert RPCs, so
// it must never reach the browser: import it only from server modules
// (src/lib/crypto-prices.ts, src/lib/metal-prices.ts) and tests. No session:
// it acts as the service, never as a signed-in user.
// Returns null when either value is missing; callers then skip the write.
export function createAdminClient(): SupabaseClient | null {
  if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) {
    return null;
  }
  return createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
