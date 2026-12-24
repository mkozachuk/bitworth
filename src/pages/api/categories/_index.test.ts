import { describe, expect, it, vi } from "vitest";
import { createSupabaseMock, createCookiesStub } from "@/test-utils/supabase-mock";

// /api/categories reads the global `asset_categories` table — no user_id
// column exists. The cross-tenant risk for this handler is "did the
// handler authenticate at all?" The contract test (Phase 1) catches the
// static pattern; this test catches the runtime case.

const mocks = vi.hoisted(() => {
  return { factory: () => null as unknown as ReturnType<typeof createSupabaseMock> };
});

vi.mock("@/lib/supabase", () => ({
  createClient: () => mocks.factory().client,
}));

import { GET } from "@/pages/api/categories/index";

describe("GET /api/categories", () => {
  it("returns 401 when no Cookie is present", async () => {
    const m = createSupabaseMock({ userId: null });
    mocks.factory = () => m;

    const request = new Request("http://localhost/api/categories");
    const response = await GET({ request, cookies: createCookiesStub() } as never);
    expect(response.status).toBe(401);
  });

  it("returns the categories on authenticated request", async () => {
    const cats = [
      { id: "cash", name: "Cash", is_liability: false, display_order: 1 },
      { id: "loan", name: "Loan", is_liability: true, display_order: 99 },
    ];
    const m = createSupabaseMock({
      userId: "user-A",
      tableResults: { asset_categories: { data: cats, error: null } },
    });
    mocks.factory = () => m;

    const request = new Request("http://localhost/api/categories", {
      headers: { Cookie: "sb-access-token=fake" },
    });
    const response = await GET({ request, cookies: createCookiesStub() } as never);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: unknown };
    expect(body.data).toEqual(cats);
  });
});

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

describe("GET /api/categories (NB-1056)", () => {
  it("GET /api/categories hides DB error text (500 FETCH_FAILED)", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      mocks.factory = () =>
        createSupabaseMock({ userId: "user-A", tableResults: { asset_categories: { data: null, error: dbError } } });
      const response = await GET({
        request: new Request("http://localhost/api/categories", { headers: { Cookie: "sb-access-token=fake" } }),
        cookies: createCookiesStub(),
      } as never);
      await expectDbErrorHidden(response, "FETCH_FAILED", "Could not load data. Please try again.", spy);
    } finally {
      spy.mockRestore();
    }
  });
});
