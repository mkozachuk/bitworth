import { describe, expect, it, vi } from "vitest";
import { createSupabaseMock, createCookiesStub, findCall } from "@/test-utils/supabase-mock";

// Per-handler integration test for /api/assets/[id] PUT and DELETE.
// The compound `id + user_id` filter is the cross-tenant defense (Risk #2
// from context/foundation/test-plan.md §2). The PUT payload-shape assertion
// pins the structural property that `user_id` is NOT in the update
// payload — a future "transfer asset" feature that adds `user_id` to the
// updates object would otherwise silently bypass the handler filter (the
// USING-only RLS gap, see plan §5 / Phase 5 migration).

const mocks = vi.hoisted(() => {
  return { factory: () => null as unknown as ReturnType<typeof createSupabaseMock> };
});

vi.mock("@/lib/supabase", () => ({
  createClient: () => mocks.factory().client,
}));

import { PUT, DELETE } from "@/pages/api/assets/[id]/index";

const userA = "user-A";
const assetId = "asset-b";

describe("PUT /api/assets/[id]", () => {
  it("uses a compound id+user_id filter", async () => {
    const m = createSupabaseMock({
      userId: userA,
      tableResults: { assets: { data: { id: assetId }, error: null } },
    });
    mocks.factory = () => m;

    const form = new FormData();
    form.set("name", "Updated name");

    const request = new Request(`http://localhost/api/assets/${assetId}`, {
      method: "PUT",
      headers: { Cookie: "sb-access-token=fake" },
      body: form,
    });
    const response = await PUT({
      request,
      cookies: createCookiesStub(),
      params: { id: assetId },
    } as never);
    expect(response.status).toBe(200);

    const idEq = findCall(m.recorded, "eq", ["id", assetId]);
    const userEq = findCall(m.recorded, "eq", ["user_id", userA]);
    expect(idEq).toBeDefined();
    expect(userEq).toBeDefined();
    if (idEq === undefined || userEq === undefined) return;
    // The id filter must come before the user_id filter in the chain
    const idIdx = m.recorded.indexOf(idEq);
    const userIdx = m.recorded.indexOf(userEq);
    expect(idIdx).toBeLessThan(userIdx);
  });

  it("update payload does NOT contain user_id", async () => {
    const m = createSupabaseMock({
      userId: userA,
      tableResults: { assets: { data: { id: assetId }, error: null } },
    });
    mocks.factory = () => m;

    const form = new FormData();
    form.set("name", "Updated name");
    form.set("amount", "200");

    const request = new Request(`http://localhost/api/assets/${assetId}`, {
      method: "PUT",
      headers: { Cookie: "sb-access-token=fake" },
      body: form,
    });
    await PUT({ request, cookies: createCookiesStub(), params: { id: assetId } } as never);

    const updateCall = m.recorded.find((c) => c.method === "update");
    expect(updateCall).toBeDefined();
    const updates = updateCall?.args[0] as Record<string, unknown>;
    expect(updates).not.toHaveProperty("user_id");
  });

  it("captures show_on_chart=false in the update payload (toggle-off)", async () => {
    const m = createSupabaseMock({
      userId: userA,
      tableResults: { assets: { data: { id: assetId }, error: null } },
    });
    mocks.factory = () => m;

    const form = new FormData();
    form.set("name", "Updated name");
    form.set("show_on_chart", "false");

    const request = new Request(`http://localhost/api/assets/${assetId}`, {
      method: "PUT",
      headers: { Cookie: "sb-access-token=fake" },
      body: form,
    });
    await PUT({ request, cookies: createCookiesStub(), params: { id: assetId } } as never);

    const updateCall = m.recorded.find((c) => c.method === "update");
    const updates = updateCall?.args[0] as Record<string, unknown>;
    expect(updates.show_on_chart).toBe(false);
  });

  it("returns 404 when the row does not match", async () => {
    const m = createSupabaseMock({
      userId: userA,
      tableResults: { assets: { data: null, error: null } },
    });
    mocks.factory = () => m;

    const form = new FormData();
    form.set("name", "Updated name");

    const request = new Request(`http://localhost/api/assets/${assetId}`, {
      method: "PUT",
      headers: { Cookie: "sb-access-token=fake" },
      body: form,
    });
    const response = await PUT({
      request,
      cookies: createCookiesStub(),
      params: { id: assetId },
    } as never);
    expect(response.status).toBe(404);
  });

  it("returns 401 when no Cookie is present", async () => {
    const m = createSupabaseMock({ userId: null });
    mocks.factory = () => m;

    const form = new FormData();
    form.set("name", "Updated name");

    const request = new Request(`http://localhost/api/assets/${assetId}`, { method: "PUT", body: form });
    const response = await PUT({
      request,
      cookies: createCookiesStub(),
      params: { id: assetId },
    } as never);
    expect(response.status).toBe(401);
  });
});

describe("DELETE /api/assets/[id]", () => {
  it("uses a compound id+user_id filter", async () => {
    const m = createSupabaseMock({
      userId: userA,
      tableResults: { assets: { data: { id: assetId }, error: null } },
    });
    mocks.factory = () => m;

    const request = new Request(`http://localhost/api/assets/${assetId}`, {
      method: "DELETE",
      headers: { Cookie: "sb-access-token=fake" },
    });
    const response = await DELETE({
      request,
      cookies: createCookiesStub(),
      params: { id: assetId },
    } as never);
    expect(response.status).toBe(200);

    expect(findCall(m.recorded, "eq", ["id", assetId])).toBeDefined();
    expect(findCall(m.recorded, "eq", ["user_id", userA])).toBeDefined();
  });

  it("returns 404 when no row matches", async () => {
    const m = createSupabaseMock({
      userId: userA,
      tableResults: { assets: { data: null, error: null } },
    });
    mocks.factory = () => m;

    const request = new Request(`http://localhost/api/assets/${assetId}`, {
      method: "DELETE",
      headers: { Cookie: "sb-access-token=fake" },
    });
    const response = await DELETE({
      request,
      cookies: createCookiesStub(),
      params: { id: assetId },
    } as never);
    expect(response.status).toBe(404);
  });

  it("returns 401 when no Cookie is present", async () => {
    const m = createSupabaseMock({ userId: null });
    mocks.factory = () => m;

    const request = new Request(`http://localhost/api/assets/${assetId}`, { method: "DELETE" });
    const response = await DELETE({
      request,
      cookies: createCookiesStub(),
      params: { id: assetId },
    } as never);
    expect(response.status).toBe(401);
  });
});

// NB-1053 C7: each validation rule family applies to a field when present.
async function putForm(fields: Record<string, string>, opts: { categoryExists?: boolean } = {}) {
  const m = createSupabaseMock({
    userId: userA,
    tableResults: { assets: { data: { id: assetId }, error: null } },
  });
  m.setTableResult("asset_categories", {
    data: opts.categoryExists === false ? null : { id: fields.category_id },
    error: null,
  });
  mocks.factory = () => m;
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  const request = new Request(`http://localhost/api/assets/${assetId}`, {
    method: "PUT",
    headers: { Cookie: "sb-access-token=fake" },
    body: form,
  });
  const response = await PUT({ request, cookies: createCookiesStub(), params: { id: assetId } } as never);
  const updateCall = m.recorded.find((c) => c.method === "update");
  return { response, updateCall, updates: updateCall?.args[0] as Record<string, unknown> | undefined };
}

async function expectPutRejected(fields: Record<string, string>, opts: { categoryExists?: boolean } = {}) {
  const { response, updateCall } = await putForm(fields, opts);
  expect(response.status).toBe(400);
  const body = (await response.json()) as { error: { code: string } };
  expect(body.error.code).toBe("VALIDATION_ERROR");
  expect(updateCall).toBeUndefined();
}

describe("PUT /api/assets/[id] validation (NB-1053)", () => {
  it("C7 name: rejects 101 chars and blank, no update", async () => {
    await expectPutRejected({ name: "x".repeat(101) });
    await expectPutRejected({ name: "   " });
  });
  it("C7 currency: rejects XXX, no update", async () => {
    await expectPutRejected({ currency: "XXX" });
  });
  it("C7 amount: rejects 12abc and 1.005, no update", async () => {
    await expectPutRejected({ amount: "12abc" });
    await expectPutRejected({ amount: "1.005" });
  });
  it("C7 quantity: rejects abc and -0.5, no update", async () => {
    await expectPutRejected({ quantity: "abc" });
    await expectPutRejected({ quantity: "-0.5" });
  });
  it("C7 category: a missing category is 400 with no update", async () => {
    await expectPutRejected({ category_id: "nope" }, { categoryExists: false });
  });
  it("C7 symbol: rejects 'B TC' for crypto and metal, no update", async () => {
    await expectPutRejected({ crypto_symbol: "B TC" });
    await expectPutRejected({ metal_symbol: "<script>" });
  });
  it("C7 notes: rejects 2001 chars, no update", async () => {
    await expectPutRejected({ notes: "n".repeat(2001) });
  });
  it("C7: valid present fields are written (trimmed name, empty quantity -> null)", async () => {
    const { response, updates } = await putForm({ name: " New ", quantity: "", category_id: "cash" });
    expect(response.status).toBe(200);
    expect(updates).toEqual({ name: "New", quantity: null, category_id: "cash" });
  });
  it("C7: PUT with only show_on_chart=false is 200 and the payload is exactly { show_on_chart: false }", async () => {
    const { response, updates } = await putForm({ show_on_chart: "false" });
    expect(response.status).toBe(200);
    expect(updates).toEqual({ show_on_chart: false });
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

describe("PUT /api/assets/[id] (NB-1056)", () => {
  it("PUT /api/assets/[id] hides DB error text (500 UPDATE_FAILED)", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      mocks.factory = () =>
        createSupabaseMock({ userId: userA, tableResults: { assets: { data: null, error: dbError } } });
      const form = new FormData();
      form.set("name", "Updated name");
      const response = await PUT({
        request: new Request(`http://localhost/api/assets/${assetId}`, {
          method: "PUT",
          headers: { Cookie: "sb-access-token=fake" },
          body: form,
        }),
        cookies: createCookiesStub(),
        params: { id: assetId },
      } as never);
      await expectDbErrorHidden(response, "UPDATE_FAILED", "Could not save changes. Please try again.", spy);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("PUT /api/assets/[id] number grammar (NB-1059)", () => {
  it("rejects amount=0x10 with 400 VALIDATION_ERROR and no update", async () => {
    await expectPutRejected({ amount: "0x10" });
  });
  it("accepts quantity=1e-8 (the edit form's seed for tiny holdings): 200, payload quantity 1e-8", async () => {
    const { response, updates } = await putForm({ quantity: "1e-8" });
    expect(response.status).toBe(200);
    expect(updates?.quantity).toBe(1e-8);
  });
});
