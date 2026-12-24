import { describe, expect, it, vi } from "vitest";
import { createSupabaseMock, createCookiesStub, findCall } from "@/test-utils/supabase-mock";

// Mock at the request boundary. The handler's own `supabase.auth.getUser()`
// runs against the Request; the mock's getUser returns a user when the
// factory is built with a userId. The test chooses userId based on whether
// the test Request carries a Cookie header — matching what a real
// missing-cookie request produces. See context/foundation/test-plan.md:43.

const mocks = vi.hoisted(() => {
  return { factory: () => null as unknown as ReturnType<typeof createSupabaseMock> };
});

vi.mock("@/lib/supabase", () => ({
  createClient: () => mocks.factory().client,
}));

import { GET, POST } from "@/pages/api/assets/index";

const userA = "user-A";

function makeRequest(url: string, init: RequestInit = {}): Request {
  return new Request(url, init);
}

describe("GET /api/assets", () => {
  it("filters by user_id and 200s on authenticated request", async () => {
    const m = createSupabaseMock({
      userId: userA,
      tableResults: { assets: { data: [{ id: "a1" }], error: null } },
    });
    mocks.factory = () => m;

    const request = makeRequest("http://localhost/api/assets", {
      headers: { Cookie: "sb-access-token=fake" },
    });
    const response = await GET({ request, cookies: createCookiesStub() } as never);
    expect(response.status).toBe(200);
    expect(findCall(m.recorded, "eq", ["user_id", userA])).toBeDefined();
    const body = (await response.json()) as { data: unknown };
    expect(body.data).toEqual([{ id: "a1" }]);
  });

  it("returns 401 when no Cookie is present", async () => {
    const m = createSupabaseMock({ userId: null });
    mocks.factory = () => m;

    const request = makeRequest("http://localhost/api/assets");
    const response = await GET({ request, cookies: createCookiesStub() } as never);
    expect(response.status).toBe(401);
  });
});

describe("POST /api/assets", () => {
  it("bakes user_id into the insert payload", async () => {
    const m = createSupabaseMock({
      userId: userA,
      tableResults: { assets: { data: { id: "new-asset" }, error: null } },
    });
    m.setTableResult("asset_categories", { data: { id: "cash" }, error: null });
    mocks.factory = () => m;

    const form = new FormData();
    form.set("name", "Test");
    form.set("amount", "100");
    form.set("currency", "USD");
    form.set("category_id", "cash");

    const request = makeRequest("http://localhost/api/assets", {
      method: "POST",
      headers: { Cookie: "sb-access-token=fake" },
      body: form,
    });
    const response = await POST({ request, cookies: createCookiesStub() } as never);
    expect(response.status).toBe(201);

    const insertCall = m.recorded.find((c) => c.method === "insert");
    expect(insertCall).toBeDefined();
    const payload = insertCall?.args[0] as Record<string, unknown>;
    expect(payload.user_id).toBe(userA);
  });

  it("includes show_on_chart=true in the insert payload when checked", async () => {
    const m = createSupabaseMock({
      userId: userA,
      tableResults: { assets: { data: { id: "new-asset" }, error: null } },
    });
    m.setTableResult("asset_categories", { data: { id: "cash" }, error: null });
    mocks.factory = () => m;

    const form = new FormData();
    form.set("name", "Test");
    form.set("amount", "100");
    form.set("currency", "USD");
    form.set("category_id", "cash");
    form.set("show_on_chart", "true");

    const request = makeRequest("http://localhost/api/assets", {
      method: "POST",
      headers: { Cookie: "sb-access-token=fake" },
      body: form,
    });
    const response = await POST({ request, cookies: createCookiesStub() } as never);
    expect(response.status).toBe(201);

    const insertCall = m.recorded.find((c) => c.method === "insert");
    const payload = insertCall?.args[0] as Record<string, unknown>;
    expect(payload.show_on_chart).toBe(true);
  });

  // The new asset takes the top slot: one below the caller's current minimum
  // `sort_order`. The first `assets` await is the min-select, the second is the
  // insert, hence the queue.
  it("places a new asset one slot above the current minimum sort_order", async () => {
    const m = createSupabaseMock({
      userId: userA,
      tableResultQueues: {
        assets: [
          { data: [{ sort_order: -2 }], error: null },
          { data: { id: "new-asset" }, error: null },
        ],
      },
    });
    m.setTableResult("asset_categories", { data: { id: "cash" }, error: null });
    mocks.factory = () => m;

    const form = new FormData();
    form.set("name", "Test");
    form.set("amount", "100");
    form.set("currency", "USD");
    form.set("category_id", "cash");

    const request = makeRequest("http://localhost/api/assets", {
      method: "POST",
      headers: { Cookie: "sb-access-token=fake" },
      body: form,
    });
    const response = await POST({ request, cookies: createCookiesStub() } as never);
    expect(response.status).toBe(201);

    const insertCall = m.recorded.find((c) => c.method === "insert");
    const payload = insertCall?.args[0] as Record<string, unknown>;
    expect(payload.sort_order).toBe(-3);
  });

  it("returns 401 when no Cookie is present", async () => {
    const m = createSupabaseMock({ userId: null });
    mocks.factory = () => m;

    const form = new FormData();
    form.set("name", "Test");
    form.set("amount", "100");
    form.set("currency", "USD");
    form.set("category_id", "cash");

    const request = makeRequest("http://localhost/api/assets", { method: "POST", body: form });
    const response = await POST({ request, cookies: createCookiesStub() } as never);
    expect(response.status).toBe(401);
  });
});

// NB-1053: server-side validation. Each case names the spec clause it covers.
const validFields: Record<string, string> = { name: "Test", amount: "100", currency: "USD", category_id: "cash" };

async function postForm(fields: Record<string, string>, opts: { categoryExists?: boolean } = {}) {
  const m = createSupabaseMock({
    userId: userA,
    tableResults: { assets: { data: { id: "new-asset" }, error: null } },
  });
  m.setTableResult("asset_categories", {
    data: opts.categoryExists === false ? null : { id: fields.category_id },
    error: null,
  });
  mocks.factory = () => m;
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  const request = makeRequest("http://localhost/api/assets", {
    method: "POST",
    headers: { Cookie: "sb-access-token=fake" },
    body: form,
  });
  const response = await POST({ request, cookies: createCookiesStub() } as never);
  const inserted = m.builders.get("assets")?.__recorded.some((c) => c.method === "insert") === true;
  const insertCall = m.recorded.find((c) => c.method === "insert");
  return { response, inserted, payload: insertCall?.args[0] as Record<string, unknown> | undefined };
}

async function expectRejected(fields: Record<string, string>, opts: { categoryExists?: boolean } = {}) {
  const { response, inserted } = await postForm({ ...validFields, ...fields }, opts);
  expect(response.status).toBe(400);
  const body = (await response.json()) as { error: { code: string; message: string } };
  expect(body.error.code).toBe("VALIDATION_ERROR");
  expect(inserted).toBe(false);
}

describe("POST /api/assets validation (NB-1053)", () => {
  it("C1: rejects a 100000-char name with 400 and no insert", async () => {
    await expectRejected({ name: "x".repeat(100000) });
  });
  it("C1: rejects a whitespace-only name", async () => {
    await expectRejected({ name: "   " });
  });
  it("C1: accepts a 100-char name (201) and stores it trimmed", async () => {
    const { response, payload } = await postForm({ ...validFields, name: ` ${"x".repeat(100)} ` });
    expect(response.status).toBe(201);
    expect(payload?.name).toBe("x".repeat(100));
  });
  it("C1: rejects a 101-char name", async () => {
    await expectRejected({ name: "x".repeat(101) });
  });

  it("C2: rejects currency=XXX with 400 and no insert", async () => {
    await expectRejected({ currency: "XXX" });
  });
  it.each(["PLN", "USD", "EUR"])("C2: accepts currency %s", async (currency) => {
    const { response } = await postForm({ ...validFields, currency });
    expect(response.status).toBe(201);
  });

  it.each([
    ["quantity", "abc"],
    ["amount", "12abc"],
    ["amount", "Infinity"],
    ["amount", "NaN"],
    ["amount", "1e16"],
    ["amount", "-1"],
    ["amount", "1.005"],
    ["quantity", "-0.5"],
  ])("C3: rejects %s=%s", async (field, value) => {
    await expectRejected({ [field]: value });
  });
  it.each(["0", "1000000000000000"])("C3: accepts amount=%s", async (amount) => {
    const { response } = await postForm({ ...validFields, amount });
    expect(response.status).toBe(201);
  });
  it("C3: accepts quantity=0.00000001", async () => {
    const { response, payload } = await postForm({ ...validFields, quantity: "0.00000001" });
    expect(response.status).toBe(201);
    expect(payload?.quantity).toBe(0.00000001);
  });
  it('C3: quantity="" is 201 with quantity null in the payload', async () => {
    const { response, payload } = await postForm({ ...validFields, quantity: "" });
    expect(response.status).toBe(201);
    expect(payload).toHaveProperty("quantity", null);
  });

  it("C4: rejects a category_id that asset_categories does not return, no insert", async () => {
    await expectRejected({ category_id: "nope" }, { categoryExists: false });
  });
  it("C4: accepts an existing category", async () => {
    const { response } = await postForm(validFields);
    expect(response.status).toBe(201);
  });
  it("C4: rejects a 65-char category_id before any lookup", async () => {
    await expectRejected({ category_id: "c".repeat(65) });
  });

  it.each(["crypto_symbol", "metal_symbol"])("C5: accepts %s with a valid symbol", async (field) => {
    const { response, payload } = await postForm({
      ...validFields,
      [field]: field === "crypto_symbol" ? "BTC" : "XAU",
    });
    expect(response.status).toBe(201);
    expect(payload?.[field]).toBe(field === "crypto_symbol" ? "BTC" : "XAU");
  });
  it.each(["crypto_symbol", "metal_symbol"])("C5: %s rejects 'B TC', '<script>' and 16 alnum chars", async (field) => {
    for (const value of ["B TC", "<script>", "A".repeat(16)]) {
      await expectRejected({ [field]: value });
    }
  });
  it.each(["crypto_symbol", "metal_symbol"])("C5: empty %s is stored as null", async (field) => {
    const { response, payload } = await postForm({ ...validFields, [field]: "" });
    expect(response.status).toBe(201);
    expect(payload).toHaveProperty(field, null);
  });

  it("C6: accepts 2000-char notes", async () => {
    const { response } = await postForm({ ...validFields, notes: "n".repeat(2000) });
    expect(response.status).toBe(201);
  });
  it("C6: rejects 2001-char notes", async () => {
    await expectRejected({ notes: "n".repeat(2001) });
  });
  it("C6: empty notes is stored as null", async () => {
    const { response, payload } = await postForm({ ...validFields, notes: "" });
    expect(response.status).toBe(201);
    expect(payload).toHaveProperty("notes", null);
  });

  it("C8: insert payload keeps exactly the pre-existing keys", async () => {
    const { payload } = await postForm(validFields);
    expect(Object.keys(payload ?? {}).sort()).toEqual(
      [
        "amount",
        "category_id",
        "crypto_symbol",
        "currency",
        "metal_symbol",
        "name",
        "notes",
        "quantity",
        "show_on_chart",
        "sort_order",
        "user_id",
      ].sort(),
    );
  });
  it("missing required field keeps the original message", async () => {
    const { response } = await postForm({ name: "Test", amount: "1", currency: "USD" });
    const body = (await response.json()) as { error: { message: string } };
    expect(response.status).toBe(400);
    expect(body.error.message).toBe("name, amount, currency, and category_id are required");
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

describe("GET /api/assets (NB-1056)", () => {
  it("GET /api/assets hides DB error text (500 FETCH_FAILED)", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      mocks.factory = () =>
        createSupabaseMock({ userId: userA, tableResults: { assets: { data: null, error: dbError } } });
      const response = await GET({
        request: makeRequest("http://localhost/api/assets", { headers: { Cookie: "sb-access-token=fake" } }),
        cookies: createCookiesStub(),
      } as never);
      await expectDbErrorHidden(response, "FETCH_FAILED", "Could not load data. Please try again.", spy);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("POST /api/assets number grammar (NB-1059)", () => {
  it("rejects amount=0x10 with 400 VALIDATION_ERROR and no insert", async () => {
    await expectRejected({ amount: "0x10" });
  });
});
