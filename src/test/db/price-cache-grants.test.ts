import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { bootDb } from "./harness";

// NB-1051: the price-cache upsert RPCs are SECURITY DEFINER (they bypass RLS
// on the cache tables), so EXECUTE decides who can set a cached price. The
// harness shim grants EXECUTE on new functions directly to anon/authenticated,
// as Supabase does, so these assertions only pass when the migrations revoke
// from those roles explicitly, not only from PUBLIC.

const FUNCTIONS = [
  {
    name: "upsert_crypto_price_cache",
    signature: "public.upsert_crypto_price_cache(text,text,numeric)",
    table: "crypto_price_cache",
    key: "coin_id",
    id: "bitcoin",
    symbol: "BTC",
  },
  {
    name: "upsert_metal_price_cache",
    signature: "public.upsert_metal_price_cache(text,text,numeric)",
    table: "metal_price_cache",
    key: "metal_id",
    id: "gold",
    symbol: "XAU",
  },
] as const;

const SEED_PRICE = "100.00000000";

describe("price-cache upsert RPCs are service-role only (PGlite)", () => {
  let db: PGlite;
  beforeAll(async () => {
    db = await bootDb();
    for (const f of FUNCTIONS) {
      await db.query(`SELECT ${f.name}($1, $2, $3)`, [f.id, f.symbol, SEED_PRICE]);
    }
  });
  afterAll(async () => {
    await db.close();
  });

  const priceOf = async (f: (typeof FUNCTIONS)[number]): Promise<string | null> => {
    const res = await db.query<{ price: string }>(
      `SELECT price_usd::text AS price FROM ${f.table} WHERE ${f.key} = $1`,
      [f.id],
    );
    return res.rows[0]?.price ?? null;
  };

  /** Call the RPC as `role` inside a transaction (SET LOCAL ROLE); returns the SQLSTATE or null. */
  const callAs = async (role: string, f: (typeof FUNCTIONS)[number], price: string): Promise<string | null> => {
    try {
      await db.transaction(async (tx) => {
        await tx.exec(`SET LOCAL ROLE ${role}`);
        await tx.query(`SELECT ${f.name}($1, $2, $3)`, [f.id, f.symbol, price]);
      });
      return null;
    } catch (error) {
      return (error as { code?: string }).code ?? "no-code";
    }
  };

  it.each(FUNCTIONS)("$name: EXECUTE is held by service_role only", async (f) => {
    const priv = await db.query<{ anon: boolean; authenticated: boolean; service_role: boolean }>(
      `SELECT has_function_privilege('anon', $1::regprocedure, 'EXECUTE') AS anon,
              has_function_privilege('authenticated', $1::regprocedure, 'EXECUTE') AS authenticated,
              has_function_privilege('service_role', $1::regprocedure, 'EXECUTE') AS service_role`,
      [f.signature],
    );
    expect(priv.rows[0]).toEqual({ anon: false, authenticated: false, service_role: true });

    // PUBLIC is grantee 0 in aclexplode; it must hold no EXECUTE either.
    const pub = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM pg_proc p, aclexplode(p.proacl) a
        WHERE p.oid = $1::regprocedure AND a.grantee = 0 AND a.privilege_type = 'EXECUTE'`,
      [f.signature],
    );
    expect(pub.rows[0].n).toBe(0);
  });

  it.each(FUNCTIONS)("$name: anon and authenticated calls are rejected with 42501, rows unchanged", async (f) => {
    expect(await priceOf(f)).toBe(SEED_PRICE);
    expect(await callAs("anon", f, "1")).toBe("42501");
    expect(await callAs("authenticated", f, "2")).toBe("42501");
    expect(await priceOf(f)).toBe(SEED_PRICE);
  });

  it.each(FUNCTIONS)("$name: service_role upserts", async (f) => {
    expect(await callAs("service_role", f, "123.45")).toBeNull();
    expect(await priceOf(f)).toBe("123.45000000");
    // Back to the seed so test order does not matter.
    expect(await callAs("service_role", f, SEED_PRICE)).toBeNull();
  });

  it("leaves no public SECURITY DEFINER function (non-trigger) executable by anon", async () => {
    // No allow-list: any new SECURITY DEFINER RPC must revoke anon explicitly.
    const res = await db.query<{ fn: string }>(
      `SELECT p.oid::regprocedure::text AS fn FROM pg_proc p
         JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.prosecdef
          AND p.prorettype <> 'trigger'::regtype
          AND has_function_privilege('anon', p.oid, 'EXECUTE')
        ORDER BY 1`,
    );
    expect(res.rows.map((r) => r.fn)).toEqual([]);
  });
});
