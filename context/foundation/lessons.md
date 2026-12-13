# Lessons Learned

> Append-only register of recurring rules and patterns. Re-read at start by /10x-frame, /10x-research, /10x-plan, /10x-plan-review, /10x-implement, /10x-impl-review.

## DB multi-table writes must be atomic

**Context**: src/pages/api/snapshots/index.ts — POST handler inserts a parent `snapshots` row, then inserts `snapshot_items` rows in a separate operation. No transaction wraps both.

**Problem**: If the second insert fails, the parent row is already committed — orphan row, no rollback, no compensating delete. Same-table operations succeeded; cross-table operation silently left dangling data.

**Rule**: Always wrap multi-table write sequences in a single atomic transaction or batch insert.

**Applies to**: API handlers doing sequential dependent inserts across related tables.

**Closed** (NB-060): the snapshot POST now writes parent + items through one `create_snapshot()` call (one transaction); the compensating delete is gone.

## Public API endpoints need explicit auth decisions

**Context**: src/pages/api/rates.ts — `GET /api/rates` does not call `supabase.auth.getUser()` to verify the session, unlike every other API route in the project.

**Problem**: Inconsistent auth pattern across the API surface. An unauthenticated request with valid env vars bypasses the check by default. Practical risk is low for rates (public financial data), but the inconsistency means any future public endpoint that skips auth will look intentional when it may be an oversight.

**Rule**: Every API route must either enforce auth or explicitly document why it's public.

**Applies to**: All new API routes added to src/pages/api/.

## Currency cast boundary

**Context**: src/lib/net-worth.ts — `convertAmount(fromCurrency: Currency, ...)`. The `Currency` literal union is canonical in src/lib/exchange-rates.ts.

**Problem**: Supabase types `Tables<'assets'>['currency']` as `string` (the SQL column is `text`). The helper needs a `Currency` for the rate lookup, so every call site reads a row and writes `asset.currency as Currency` — 7 casts across 4 files at last count. Broadening the parameter to accept `string` would push the unsafe narrowing into the helper; rejecting the call-site cast and switching to a Zod parse would push the runtime cost onto every call. The current shape is type-honest at the boundary and unsafe at the call site.

**Rule**: Keep `convertAmount` typed as `Currency`. The call-site `as Currency` casts are the agreed compromise — do not silently widen the helper. If a future column changes its Supabase type (e.g. to a Postgres enum), revisit and remove the casts.

**Applies to**: Any helper that needs a `Currency` parameter and is called with `Tables<'assets'>['currency']` rows.

## Vitest needs `vite-tsconfig-paths` for the `@/*` alias to resolve

**Context**: vitest.config.ts:1-8; src/lib/net-worth.test.ts:2-3

**Problem**: The vitest bootstrap plan claimed Vite 7 auto-resolves tsconfig paths. It does not — the community uses `vite-tsconfig-paths` for it. The single existing test file uses a relative import (`./net-worth`), not the `@/*` alias, so alias resolution is unverified end-to-end. The next test that imports across directories will surface this.

**Rule**: Always include `vite-tsconfig-paths` in `vitest.config.ts` when the project uses TypeScript path aliases (`@/*`). Vitest does not auto-resolve tsconfig paths — the plugin is required for any test that imports across directories using the `@/` prefix.

**Applies to**: `vitest.config.ts` and any future Vitest configuration in this project. The plugin is already installed (`vite-tsconfig-paths@^5.1.4`) and configured; this rule prevents accidental removal.

## RLS USING-only is not enough for write-scope isolation

**Context**: supabase/migrations/20260529190856_initial_schema.sql:85-104 — every user-owned table (`user_preferences`, `assets`, `snapshots`, `snapshot_items`) has a `FOR ALL USING (auth.uid() = user_id)` policy. There is no `WITH CHECK` clause. The handler-level `.eq("user_id", user.id)` filter is therefore the only defense against a write-scope takeover on the update path.

**Problem**: In Postgres RLS, `USING` gates row visibility for SELECT/UPDATE/DELETE. It does NOT constrain the new/updated row on INSERT/UPDATE. Without `WITH CHECK`, an `UPDATE` like `from("assets").update({ user_id: "<someone-else>" }).eq("id", id)` is permitted by the policy — Postgres checks that the existing row is visible (USING matches) but does not check the resulting row. The handler filter prevents this by ensuring the matched row is the caller's; the `updates` payload at `src/pages/api/assets/[id]/index.ts:55-77` never includes `user_id` in the keys. A future feature that adds "transfer asset" and writes `user_id` to the update payload would silently bypass the policy — RLS USING alone is insufficient.

**Rule**: For tables with a `user_id` column, always pair `USING (auth.uid() = user_id)` with `WITH CHECK (auth.uid() = user_id)`. The pair is the canonical defense-in-depth shape; USING alone is not belt-and-suspenders, it is half a belt.

**Applies to**: Any new RLS policy on a user-owned table. Audited in the Phase 5 migration `supabase/migrations/<timestamp>_rls_with_check.sql` for the four existing user-owned policies.

**Closed**: Phase 5 of `testing-critical-path-api-integration` — `WITH CHECK` clauses added to the four user-owned policies in the migration.

## A double submit saved a second snapshot parent (was: "`(snapshot_id, asset_id)` has no unique constraint")

**Context**: an earlier version of this lesson said `snapshot_items` lacked a unique constraint on `(snapshot_id, asset_id)`. That premise was wrong: `snapshot_items` has no `asset_id` column (supabase/migrations/20260529190856_initial_schema.sql — items carry `category_id`, `name` and amounts, a point-in-time copy, not a link to the asset). Two concurrent POSTs never share a `snapshot_id`, so no per-item constraint could have caught them.

**Problem**: the real risk was one level up. A double submit (a retry after a lost response, a double click, two tabs) ran the whole POST twice and committed two parent `snapshots` rows for one save, each with its own full set of items. Nothing in the schema said "this is the same save".

**Rule**: idempotency belongs on the parent, keyed by the client's intent: the client mints one id per save intent and the database enforces it with a unique index, checked by `INSERT … ON CONFLICT DO NOTHING` in the same transaction as the children, never by select-then-insert.

**Applies to**: any user-triggered create that writes a parent plus children and can be retried.

**Closed** (NB-060): `snapshots.client_request_id` + partial unique index `(user_id, client_request_id) WHERE client_request_id IS NOT NULL` + `create_snapshot()` (supabase/migrations/20261126070000_atomic_snapshot_save.sql); the save dialog sends one `crypto.randomUUID()` per intent. Pinned in src/test/db/create-snapshot.test.ts (replay, other user, rollback) and src/pages/api/snapshots/_index.test.ts (201 vs 200 replay).

## Empty-assets on snapshot POST still creates a parent row

**Context**: src/pages/api/snapshots/index.ts:140 — the snapshot POST handler skips the items insert when `assets.length === 0`, but a parent `snapshots` row with `total_net_worth: 0` is still committed. The chart would render a single zero point at the click of "Save snapshot" on a fresh account.

**Problem**: The current behavior may be intentional (preserve the history of when the user took the snapshot) or accidental (no short-circuit guard on parent insert). Either way, the behavior is undocumented and the test now pins it so a future refactor is observable.

**Rule**: When a handler has a partial-failure branch (skip items, keep parent), the product decision behind that branch should be documented inline or in a lesson. Code that "obviously" does the right thing rarely is.

**Applies to**: Any handler with partial-write semantics where the short-circuit is not the obvious default.

**Open — product question**: Should the handler skip the parent insert entirely when `assets.length === 0`, or is a zero-value snapshot a deliberate artifact of "user clicked save"? The test pins the current behavior; the product call is open.

## SECURITY DEFINER functions need an explicit `SET search_path`

**Context**: supabase/migrations/20260529190856_initial_schema.sql:121-127 — the `on_auth_user_created` trigger function is `SECURITY DEFINER` and references the unqualified table name `user_preferences`. There is no `SET search_path` on the function.

**Problem**: Postgres defaults SECURITY DEFINER functions to a "safe" search_path of `pg_catalog, pg_temp`. An unqualified `user_preferences` resolves to nothing inside the function, so every signup fails with `ERROR: relation "user_preferences" does not exist`. The pre-existing `user_preferences` was created with a prior search_path assumption and survived only because the bug had not been triggered in production yet — `supabase db reset` rebuilt the schema from scratch and surfaced it. Closed in `supabase/migrations/20260603130000_fix_on_auth_user_created_search_path.sql` (recreates the function with `SET search_path = public, pg_temp`).

**Rule**: Every `SECURITY DEFINER` function must either (a) include `SET search_path = <schema>, pg_temp` in its definition or (b) fully qualify every table reference (`public.user_preferences`). The default search_path for SECURITY DEFINER is not the caller's — Postgres strips the caller's mutable schemas as a defense against search_path attacks, so the function effectively lives in `pg_catalog, pg_temp` unless told otherwise.

**Applies to**: Any new trigger or helper marked `SECURITY DEFINER` in `supabase/migrations/`. Also any `SECURITY INVOKER` function that relies on the caller's search_path (less common, but if the caller's role has been customized, prefer explicit settings).

## Nav items live in two files — desktop and mobile

**Context**: src/components/Topbar.astro (desktop horizontal nav, `sm:inline-flex`) and src/components/TopbarMenu.tsx (mobile Radix dropdown, `sm:hidden`). The asset-balancer plan's nav contract named only TopbarMenu.tsx.

**Problem**: The two components render parallel copies of the same nav items at different breakpoints. A plan or change that adds/edits a nav item in only TopbarMenu.tsx (the mobile dropdown) ships a feature that is unreachable from the desktop nav — and vice versa. The asset-balancer "Balance" link had to be added to Topbar.astro as an unplanned completeness fix because the plan referenced only the mobile file.

**Rule**: Any nav-item change must touch BOTH Topbar.astro (desktop) and TopbarMenu.tsx (mobile). When planning a nav change, name both files in the plan's Changes Required.

**Applies to**: Any change that adds, removes, renames, or reorders a top-bar navigation entry.

## Seed-injected RNG is the testability seam for stochastic modules

- **Context**: Any new pure module that uses randomness/simulation (Monte Carlo, sampling, jitter, shuffles) — e.g. src/lib/monte-carlo.ts.
- **Problem**: A module that calls Math.random() internally is non-deterministic, so its math can't be pinned with fixed-seed oracles and any UI built on it isn't reproducible across reloads. monte-carlo.ts avoided this by taking an explicit `seed`, threading it through mulberry32, and consuming the RNG in a fixed order (outer paths, inner years, exactly one Gaussian draw per path-year) — which made the stochastic math cheaply unit-testable and the Forecast page reproducible.
- **Rule**: Any stochastic/randomized module must inject the seed (caller-supplied), never call Math.random() internally, and keep the RNG consumption order fixed and documented so a test can replay the same sequence as an independent oracle.
- **Applies to**: plan, implement, impl-review

## Verify iOS gestures in WebKit, not Chrome touch emulation

- **Context**: Any change whose acceptance depends on touch or pointer gesture behaviour on iOS — drag-and-drop, swipe, long-press — in `src/components/**`, including the installed PWA (S-08).
- **Problem**: Chrome's touch emulation never fires `pointercancel` mid-gesture, so a PointerSensor-only dnd-kit setup passes a narrow-viewport check and is dead on a real iPhone. S-25 shipped exactly this way: plan row 3.10 recorded the drag handle as verified on device, yet in the installed PWA the handle rendered and nothing dragged.
- **Rule**: Never accept a touch-gesture check run in Chrome's touch emulation. Verify in Playwright **WebKit** with `devices["iPhone 13"]`, and explicitly model iOS's cancellation: dispatch `pointercancel` partway through the gesture while continuing to dispatch `touchmove`. If the interaction survives that, it survives iOS.
- **Applies to**: plan, implement, impl-review

## Derived amounts stored on a row go stale — refresh before you record

**Context**: `assets.amount` for crypto / precious-metals holdings is `quantity × price`, computed once in the browser at entry/edit time (`PricedQuantityFields.tsx`) and stored as a fiat total. `POST /api/snapshots` used that stored figure verbatim.

**Problem**: The recorded net-worth series tracked FX drift (re-converted every save) but not the asset itself — BTC carried at $59,941 while live was ~$78,636, gold at $4,053 vs ~$4,456/ozt, ≈$2.6k understated in one month. Nothing in the UI showed the "as-of" date of the stored amount, so the number looked authoritative.

**Rule**: A stored value derived from an external price is a cache, not a fact. Anything that _records_ it (snapshot, export, projection seed) must refresh it first through `repriceAssets` (`src/lib/reprice.ts`), and a refresh miss must be surfaced, not silently absorbed.

**Applies to**: Snapshot POST, any future "Refresh prices" action, any new priced category (equities would need the same path).

## A form that always persists its seeded value manufactures an override

**Context**: `FireCalculatorForm` seeds "Starting principal" from live net worth and, on every save, wrote it to `fire_starting_principal_override` — even when the user never touched it.

**Problem**: The "override" silently equalled whatever net worth was at the last FIRE save, so the projection drifted from the live number on every later visit and the field looked like it was moving by itself (97,200 → 113,950 with no user intent).

**Rule**: An optional override column is only written when the value differs from its seed; equal-to-seed sends `null` to clear it. The API must accept `null` for such columns (`nullable` in `FIRE_FIELD_SPECS`).

**Applies to**: Any "seeded from X, override to model Y" input backed by a nullable column.

## Reference tables need row level security too

**Context**: supabase/migrations/20260529190856_initial_schema.sql created `asset_categories` (the seeded category list) without `ENABLE ROW LEVEL SECURITY`; the Supabase advisor flagged it on the hosted project. src/test/db/migrations.test.ts only checked tables that have a `user_id` column.

**Problem**: Supabase grants every new `public` table to `anon` and `authenticated`, so a table without RLS is writable with the browser key: anyone could insert, update, delete or truncate the categories. The DB gate missed it because its `user_id` filter skipped every table that is not user-owned.

**Rule**: Every `public` table gets RLS in the migration that creates it, reference tables included, plus grants trimmed to what the app reads. RLS does not govern TRUNCATE: revoke it (and the other writes) explicitly.

**Applies to**: Any new table in supabase/migrations.

**Closed** (NB-942): `supabase/migrations/20261201200000_asset_categories_rls.sql` enables RLS with a SELECT policy for `authenticated`, revokes everything from `anon` and all writes from `authenticated`. The gate in src/test/db/migrations.test.ts now covers every public table (relkind r/p, no `user_id` filter, no allow-list); src/test/db/asset-categories.test.ts pins the reads and refused writes.

## Workers static assets bypass middleware: headers for assets live in public/_headers

**Context**: wrangler.jsonc serves `./dist` through the `assets` binding. `/_astro/*`, icons, the manifest, `offline.html` and `sw.js` are answered by the assets layer before the Worker runs, so `src/middleware.ts` never sees them (audit F5, NB-1052).

**Problem**: A header set only in middleware reaches SSR pages and API routes but not one static file; the gap is invisible in `astro dev`.

**Rule**: Security headers for static assets go in `public/_headers`, mirrored from `src/lib/security-headers.ts`; check both response classes on `npm run preview` (workerd), not on the dev server.

**Applies to**: Any header that must be on every response (CSP, framing, HSTS, caching policy).

## Client-side checks are not validation

**Context**: `POST/PUT /api/assets` trusted the browser form: `parseFloat(amount)` with a NaN check, no length, currency, category or symbol checks (NB-1053).

**Problem**: `parseFloat` prefix-parses, so `"12abc"` was stored as 12 and `quantity=abc` reached the DB as NaN. `input type=number` and `min` stop nobody who sends a request directly; a 100 000-char name or `currency=XXX` went straight to the insert (the latter as a 500 from the CHECK constraint).

**Rule**: The server owns every limit. Parse numbers with `Number(trimmed)` plus a finite check, never `parseFloat`. Validate before any DB call and answer 400 `VALIDATION_ERROR` naming the field. The form imports the limits (`src/lib/asset-validation.ts`) so the numbers live in one place.

**Applies to**: Any route that reads `formData()` or JSON from the browser.

## DB error text goes to the log, never to the client

**Context**: Every API route answered `{ error: { message: error.message } }` straight from the Supabase/Postgres error, and sign-in redirected to `/auth/signin?error=<GoTrue message>` which the page rendered verbatim (NB-1056).

**Problem**: Postgres messages name relations, columns and constraints; GoTrue messages tell an attacker whether an account exists or is unconfirmed. A crafted `?error=` URL also displayed any text on the sign-in page.

**Rule**: Return `serverError(code, err, "<route> <METHOD>")` from `src/lib/api-error.ts`: fixed message per code to the client, raw text to `console.error` only, nothing from the request in the log line. Redirect with a fixed code and map it through `signInErrorMessage`. App-built 400 messages stay.

**Applies to**: Any new route or redirect that reports a failure from Supabase.

## Inline event handlers are blocked by `script-src 'self'`

**Context**: `public/offline.html` had `<button onclick="location.reload()">`; the static-asset CSP in `public/_headers` allows only `script-src 'self'`, so Retry did nothing offline (NB-1088).

**Problem**: A `script-src` without `'unsafe-hashes'` blocks every inline event-handler attribute, and the failure is silent in the page.

**Rule**: Bind handlers from an external same-origin file (`public/offline.js`, precached by the SW) with `addEventListener`. Never add `'unsafe-inline'`/`'unsafe-hashes'` to fix one button.

**Applies to**: Any static page under `public/` served with `public/_headers`.

## SECURITY DEFINER RPCs: revoke from anon/authenticated explicitly, not only PUBLIC

**Context**: `upsert_crypto_price_cache` and `upsert_metal_price_cache` (supabase/migrations/20260531223101_crypto_price_cache.sql, 20260712120000_metal_price_cache.sql) are SECURITY DEFINER and were called from the request client. Atropos' hosted recon (NB-1051) found EXECUTE held by PUBLIC, anon, authenticated and service_role.

**Problem**: A SECURITY DEFINER function bypasses RLS, so its EXECUTE grant is the only gate. Supabase's default privileges grant EXECUTE on every new function directly to anon and authenticated, so `REVOKE ... FROM PUBLIC` alone changes nothing for them: anyone holding the browser key could set any cached price.

**Rule**: Every SECURITY DEFINER RPC revokes EXECUTE from PUBLIC and every API role that should not call it, by name, in the migration that creates it, and grants only the intended role. Writes that only the server should make go through the service-role client (`src/lib/supabase-admin.ts`), never the request client.

**Applies to**: Any new function in supabase/migrations. The gate in src/test/db/price-cache-grants.test.ts fails on any `public` non-trigger SECURITY DEFINER function executable by anon (no allow-list).
