import { describe, expect, it, vi } from "vitest";
import { createSupabaseMock, createCookiesStub } from "@/test-utils/supabase-mock";

// Error-path coverage for this route (NB-1056): a database failure answers a
// generic message and the raw error text only reaches the server log.

const mocks = vi.hoisted(() => {
  return { factory: () => null as unknown as ReturnType<typeof createSupabaseMock> };
});

vi.mock("@/lib/supabase", () => ({
  createClient: () => mocks.factory().client,
}));

import { PUT } from "@/pages/api/allocation-targets/index";

const userA = "user-A";
const cardId = "11111111-1111-4111-8111-111111111111";
const assetId = "22222222-2222-4222-8222-222222222222";

// NB-1056: the database error text goes to the server log, never to the client.
const SENTINEL = 'SENTINEL relation "assets" violates check constraint "x"';
const dbError = { code: "23514", message: SENTINEL };

async function expectDbErrorHidden(
  response: Response,
  code: string,
  message: string,
  spy: { mock: { calls: unknown[][] } },
) {
  expect(response.status).toBe(500);
  const body = (await response.json()) as { error: { code: string; message: string } };
  expect(body.error.code).toBe(code);
  const text = JSON.stringify(body);
  expect(text).not.toContain(SENTINEL);
  expect(text).not.toContain("relation");
  expect(text).not.toContain("constraint");
  expect(body.error.message).toBe(message);
  expect(spy.mock.calls.some((args) => typeof args[0] === "string" && args[0].includes(SENTINEL))).toBe(true);
}

describe("PUT /api/allocation-targets (NB-1056)", () => {
  it("PUT /api/allocation-targets hides DB error text (500 UPDATE_FAILED)", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      mocks.factory = () =>
        createSupabaseMock({
          userId: userA,
          tableResults: {
            allocation_cards: { data: { id: cardId }, error: null },
            // NB-1054: the caller owns the submitted asset, so the request reaches the upsert.
            assets: { data: [{ id: assetId }], error: null },
            allocation_targets: { data: null, error: dbError },
          },
        });
      const response = await PUT({
        request: new Request("http://localhost/api/allocation-targets", {
          method: "PUT",
          headers: { Cookie: "sb-access-token=fake", "Content-Type": "application/json" },
          body: JSON.stringify({
            card_id: cardId,
            targets: [{ asset_id: assetId, target_pct: 50 }],
          }),
        }),
        cookies: createCookiesStub(),
      } as never);
      await expectDbErrorHidden(response, "UPDATE_FAILED", "Could not save changes. Please try again.", spy);
    } finally {
      spy.mockRestore();
    }
  });

  async function putTargets(): Promise<Response> {
    return PUT({
      request: new Request("http://localhost/api/allocation-targets", {
        method: "PUT",
        headers: { Cookie: "sb-access-token=fake", "Content-Type": "application/json" },
        body: JSON.stringify({ card_id: cardId, targets: [{ asset_id: assetId, target_pct: 50 }] }),
      }),
      cookies: createCookiesStub(),
    } as never);
  }

  // NB-1054: the asset ownership query fails.
  it("PUT /api/allocation-targets hides DB error text when the asset query fails (500 FETCH_FAILED)", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const m = createSupabaseMock({
        userId: userA,
        tableResults: {
          allocation_cards: { data: { id: cardId }, error: null },
          assets: { data: null, error: dbError },
          allocation_targets: { data: [], error: null },
        },
      });
      mocks.factory = () => m;
      const response = await putTargets();
      await expectDbErrorHidden(response, "FETCH_FAILED", "Could not load data. Please try again.", spy);
      const targetMethods = (m.builders.get("allocation_targets")?.__recorded ?? []).map((c) => c.method);
      expect(targetMethods).not.toContain("upsert");
      expect(targetMethods).not.toContain("delete");
    } finally {
      spy.mockRestore();
    }
  });

  // NB-1054: null data with no error owns nothing — 404, not a TypeError.
  it("PUT /api/allocation-targets answers 404 NOT_FOUND when the asset query returns null data", async () => {
    const m = createSupabaseMock({
      userId: userA,
      tableResults: {
        allocation_cards: { data: { id: cardId }, error: null },
        assets: { data: null, error: null },
        allocation_targets: { data: [], error: null },
      },
    });
    mocks.factory = () => m;
    const response = await putTargets();
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: { code: "NOT_FOUND", message: "Asset not found" } });
    const targetMethods = (m.builders.get("allocation_targets")?.__recorded ?? []).map((c) => c.method);
    expect(targetMethods).not.toContain("upsert");
    expect(targetMethods).not.toContain("delete");
  });
});
