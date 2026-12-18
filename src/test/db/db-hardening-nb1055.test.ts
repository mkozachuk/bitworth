import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asAnon, asSuperuser, asUser, bootDb } from "./harness";
import { USER_A, USER_B, seedUser } from "./fixtures";

// NB-1055 (audit F9, DB half): allocation_targets writes must point at the
// caller's own asset and card, and the price caches take no direct DML from
// the API roles (only the SECURITY DEFINER upsert functions write them).

/** SQLSTATE of the rejection, or "ok" when the statement went through. */
async function codeOf(run: Promise<unknown>): Promise<string> {
  try {
    await run;
    return "ok";
  } catch (error) {
    return String((error as { code?: unknown }).code);
  }
}

describe("allocation_targets owner check on real Postgres", () => {
  let db: PGlite;
  let aAsset: string;
  let aCard: string;
  let bCard: string;
  let bAsset1: string;
  let bAsset3: string;
  let bTarget: string;

  const firstId = async (sql: string, params: unknown[]): Promise<string> =>
    (await db.query<{ id: string }>(sql, params)).rows[0].id;

  beforeAll(async () => {
    db = await bootDb();
    await seedUser(db, USER_A, "A");
    await seedUser(db, USER_B, "B");
    await asSuperuser(db);
    aAsset = await firstId("SELECT id FROM assets WHERE user_id = $1 ORDER BY id LIMIT 1", [USER_A]);
    aCard = await firstId("SELECT id FROM allocation_cards WHERE user_id = $1 ORDER BY id LIMIT 1", [USER_A]);
    bCard = await firstId("SELECT id FROM allocation_cards WHERE user_id = $1 ORDER BY id LIMIT 1", [USER_B]);
    bTarget = await firstId("SELECT id FROM allocation_targets WHERE user_id = $1 ORDER BY id LIMIT 1", [USER_B]);
    bAsset1 = await firstId("SELECT asset_id AS id FROM allocation_targets WHERE id = $1", [bTarget]);
    // B's asset that sits in no target yet: the positive-control insert.
    bAsset3 = await firstId(
      "SELECT id FROM assets WHERE user_id = $1 AND id NOT IN (SELECT asset_id FROM allocation_targets) LIMIT 1",
      [USER_B],
    );
  });
  afterAll(async () => {
    await db.close();
  });

  /** Superuser view: allocation_targets row count, and B's probe row. */
  const state = async () => {
    await asSuperuser(db);
    const n = (await db.query<{ n: number }>("SELECT count(*)::int AS n FROM allocation_targets")).rows[0].n;
    const row = (
      await db.query<{ user_id: string; card_id: string; asset_id: string; target_pct: string }>(
        "SELECT user_id, card_id, asset_id, target_pct FROM allocation_targets WHERE id = $1",
        [bTarget],
      )
    ).rows[0];
    return { n, row };
  };

  const insertAsB = async (cardId: string, assetId: string) => {
    await asUser(db, USER_B);
    try {
      return await db.query(
        "INSERT INTO allocation_targets (user_id, card_id, asset_id, target_pct) VALUES ($1, $2, $3, 10)",
        [USER_B, cardId, assetId],
      );
    } finally {
      await asSuperuser(db);
    }
  };

  const updateAsB = async (set: string, value: unknown) => {
    await asUser(db, USER_B);
    try {
      return await db.query(`UPDATE allocation_targets SET ${set} = $1 WHERE id = $2`, [value, bTarget]);
    } finally {
      await asSuperuser(db);
    }
  };

  it("INSERT with B's own card and A's asset is refused", async () => {
    const before = await state();
    await expect(insertAsB(bCard, aAsset)).rejects.toThrow(/row-level security/);
    expect(await state()).toEqual(before);
  });

  it("INSERT with A's card and B's own asset is refused", async () => {
    const before = await state();
    await expect(insertAsB(aCard, bAsset3)).rejects.toThrow(/row-level security/);
    expect(await state()).toEqual(before);
  });

  it("UPDATE of B's own target to A's asset is refused", async () => {
    const before = await state();
    await expect(updateAsB("asset_id", aAsset)).rejects.toThrow(/row-level security/);
    expect(await state()).toEqual(before);
  });

  it("UPDATE of B's own target to A's card is refused", async () => {
    const before = await state();
    await expect(updateAsB("card_id", aCard)).rejects.toThrow(/row-level security/);
    expect(await state()).toEqual(before);
  });

  it("positive control: INSERT with B's own card and B's own asset succeeds", async () => {
    const before = await state();
    await insertAsB(bCard, bAsset3);
    const after = await state();
    expect(after.n).toBe(before.n + 1);
    const res = await db.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM allocation_targets WHERE user_id = $1 AND card_id = $2 AND asset_id = $3",
      [USER_B, bCard, bAsset3],
    );
    expect(res.rows[0].n).toBe(1);
  });

  it("positive control: UPDATE of target_pct on B's own target succeeds", async () => {
    const before = await state();
    await updateAsB("target_pct", 55.5);
    const after = await state();
    expect(after.n).toBe(before.n);
    expect(after.row).toEqual({ ...before.row, target_pct: "55.50" });
    expect(after.row.asset_id).toBe(bAsset1);
  });
});

const CACHES = [
  { table: "crypto_price_cache", key: "coin_id", symbol: "coin_symbol", upsert: "upsert_crypto_price_cache" },
  { table: "metal_price_cache", key: "metal_id", symbol: "metal_symbol", upsert: "upsert_metal_price_cache" },
] as const;
const ROLES = ["anon", "authenticated"] as const;
const WRITES = ["INSERT", "UPDATE", "DELETE", "TRUNCATE"] as const;

describe("price cache DML on real Postgres", () => {
  let db: PGlite;

  beforeAll(async () => {
    db = await bootDb();
    await db.query("INSERT INTO auth.users (id) VALUES ($1)", [USER_A]);
  });
  afterAll(async () => {
    await db.close();
  });

  /** Superuser: put the two seeded rows back (a surviving TRUNCATE would wipe them). */
  const reseed = async (table: string, key: string, symbol: string) => {
    await asSuperuser(db);
    await db.exec(`DELETE FROM ${table}`);
    await db.exec(
      `INSERT INTO ${table} (${key}, ${symbol}, price_usd, fetched_at) VALUES
         ('nb1055-one', 'ONE', 100.5, '2026-12-01T00:00:00Z'),
         ('nb1055-two', 'TWO', 2.25, '2026-12-01T00:00:00Z')`,
    );
  };

  /** Superuser view: every row, ordered. */
  const rows = async (table: string) => {
    await asSuperuser(db);
    return (await db.query(`SELECT * FROM ${table} ORDER BY id`)).rows;
  };

  const as = async (role: (typeof ROLES)[number]) => {
    if (role === "anon") await asAnon(db);
    else await asUser(db, USER_A);
  };

  const writeSql = (write: (typeof WRITES)[number], table: string, key: string, symbol: string): string => {
    switch (write) {
      case "INSERT":
        return `INSERT INTO ${table} (${key}, ${symbol}, price_usd) VALUES ('nb1055-probe', 'PRB', 1)`;
      case "UPDATE":
        return `UPDATE ${table} SET price_usd = 0.01`;
      case "DELETE":
        return `DELETE FROM ${table}`;
      case "TRUNCATE":
        return `TRUNCATE ${table}`;
    }
  };

  describe.each(CACHES)("$table", ({ table, key, symbol, upsert }) => {
    describe.each(ROLES)("as %s", (role) => {
      it.each(WRITES)("%s is refused with 42501 and changes nothing", async (write) => {
        await reseed(table, key, symbol);
        const before = await rows(table);
        await as(role);
        let code: string;
        try {
          code = await codeOf(db.query(writeSql(write, table, key, symbol)));
        } finally {
          await asSuperuser(db);
        }
        expect(code).toBe("42501");
        expect(await rows(table)).toEqual(before);
      });

      it("SELECT returns the seeded rows", async () => {
        await reseed(table, key, symbol);
        await as(role);
        try {
          const res = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`);
          expect(res.rows[0].n).toBeGreaterThan(0);
          expect(res.rows[0].n).toBe(2);
        } finally {
          await asSuperuser(db);
        }
      });
    });

    it("grants: SELECT only for anon and authenticated, all four writes for service_role", async () => {
      await asSuperuser(db);
      const privs = (
        await db.query<{ role: string; priv: string; has: boolean }>(
          `SELECT r AS role, p AS priv, has_table_privilege(r, $1, p) AS has
             FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) r,
                  unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p
            ORDER BY r, p`,
          [`public.${table}`],
        )
      ).rows;
      expect(privs).toHaveLength(15);
      const granted = privs.filter((x) => x.has).map((x) => `${x.role}:${x.priv}`);
      expect(granted).toEqual([
        "anon:SELECT",
        "authenticated:SELECT",
        "service_role:DELETE",
        "service_role:INSERT",
        "service_role:SELECT",
        "service_role:TRUNCATE",
        "service_role:UPDATE",
      ]);
    });

    it("the SECURITY DEFINER upsert still writes when called as service_role", async () => {
      await reseed(table, key, symbol);
      await db.exec("SET ROLE service_role");
      try {
        await db.query(`SELECT ${upsert}('nb1055-one', 'ONE', 321.5)`);
        await db.query(`SELECT ${upsert}('nb1055-new', 'NEW', 7)`);
      } finally {
        await asSuperuser(db);
      }
      const res = await db.query<{ k: string; price: string }>(
        `SELECT ${key} AS k, price_usd::text AS price FROM ${table} ORDER BY ${key}`,
      );
      expect(res.rows).toEqual([
        { k: "nb1055-new", price: "7.00000000" },
        { k: "nb1055-one", price: "321.50000000" },
        { k: "nb1055-two", price: "2.25000000" },
      ]);
    });
  });
});
