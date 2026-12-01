import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asAnon, asSuperuser, asUser, bootDb } from "./harness";
import { USER_A } from "./fixtures";

// NB-942: asset_categories is a seeded reference table. Signed-in users read
// it; nobody writes it through the API roles (anon has no access at all).
describe("asset_categories access on real Postgres", () => {
  let db: PGlite;
  let seeded: number;
  let liabilityId: string;
  let assetId: string;

  beforeAll(async () => {
    db = await bootDb();
    await db.query("INSERT INTO auth.users (id) VALUES ($1)", [USER_A]);
    seeded = (await db.query<{ n: number }>("SELECT count(*)::int AS n FROM asset_categories")).rows[0].n;
    liabilityId = (
      await db.query<{ id: string }>("SELECT id FROM asset_categories WHERE is_liability ORDER BY id LIMIT 1")
    ).rows[0].id;
    assetId = (
      await db.query<{ id: string }>("SELECT id FROM asset_categories WHERE NOT is_liability ORDER BY id LIMIT 1")
    ).rows[0].id;
  });
  afterAll(async () => {
    await db.close();
  });

  const as = async (role: "anon" | "authenticated") => {
    if (role === "anon") await asAnon(db);
    else await asUser(db, USER_A);
  };

  /** Superuser view: row count and the is_liability flags of the two probe rows. */
  const state = async () => {
    await asSuperuser(db);
    const n = (await db.query<{ n: number }>("SELECT count(*)::int AS n FROM asset_categories")).rows[0].n;
    const flags = (
      await db.query<{ id: string; is_liability: boolean }>(
        "SELECT id, is_liability FROM asset_categories WHERE id = ANY($1::text[]) ORDER BY id",
        [[liabilityId, assetId]],
      )
    ).rows;
    return { n, flags };
  };

  it("as authenticated, SELECT returns every seeded row", async () => {
    expect(seeded).toBeGreaterThan(0);
    await asUser(db, USER_A);
    try {
      const res = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM asset_categories");
      expect(res.rows[0].n).toBe(seeded);
    } finally {
      await asSuperuser(db);
    }
  });

  it("as anon, SELECT is refused", async () => {
    await asAnon(db);
    try {
      await expect(db.query("SELECT count(*) FROM asset_categories")).rejects.toThrow(/permission denied/);
    } finally {
      await asSuperuser(db);
    }
  });

  describe.each(["anon", "authenticated"] as const)("as %s, writes are refused", (role) => {
    it("INSERT of a new row", async () => {
      const before = await state();
      await as(role);
      try {
        await expect(
          db.query(
            "INSERT INTO asset_categories (id, name, is_liability, display_order) VALUES ('nb942_probe', 'Probe', false, 999)",
          ),
        ).rejects.toThrow(/permission denied/);
      } finally {
        expect(await state()).toEqual(before);
      }
    });

    it("UPDATE of is_liability on an existing row", async () => {
      const before = await state();
      await as(role);
      try {
        await expect(
          db.query("UPDATE asset_categories SET is_liability = NOT is_liability WHERE id = $1", [liabilityId]),
        ).rejects.toThrow(/permission denied/);
      } finally {
        expect(await state()).toEqual(before);
      }
    });

    it("DELETE of an existing row", async () => {
      const before = await state();
      await as(role);
      try {
        await expect(db.query("DELETE FROM asset_categories WHERE id = $1", [assetId])).rejects.toThrow(
          /permission denied/,
        );
      } finally {
        expect(await state()).toEqual(before);
      }
    });
  });

  it("grants: no write privilege for anon or authenticated, SELECT for authenticated only", async () => {
    await asSuperuser(db);
    const privs = (
      await db.query<{ role: string; priv: string; has: boolean }>(
        `SELECT r AS role, p AS priv, has_table_privilege(r, 'public.asset_categories', p) AS has
           FROM unnest(ARRAY['anon', 'authenticated']) r,
                unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p
          ORDER BY r, p`,
      )
    ).rows;
    const granted = privs.filter((x) => x.has).map((x) => `${x.role}:${x.priv}`);
    expect(granted).toEqual(["authenticated:SELECT"]);
    expect(privs).toHaveLength(10);
  });
});
