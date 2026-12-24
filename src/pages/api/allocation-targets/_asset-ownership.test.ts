import { describe, expect, it, vi } from "vitest";
import { createSupabaseMock, createCookiesStub, findCall } from "@/test-utils/supabase-mock";

// PUT /api/allocation-targets must only accept asset ids the caller owns. RLS on
// allocation_targets checks the row's user_id (stamped by the route), and the
// asset foreign key accepts any existing asset, so the route itself refuses a
// foreign asset id: 404, one generic message, and NOTHING written to
// allocation_targets. A foreign id and a never-existing id answer identically.

const mocks = vi.hoisted(() => {
  return { factory: () => null as unknown as ReturnType<typeof createSupabaseMock> };
});

vi.mock("@/lib/supabase", () => ({
  createClient: () => mocks.factory().client,
}));

import { PUT } from "@/pages/api/allocation-targets/index";

const userB = "user-B";
const cardId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const ownAsset = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ownAsset2 = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
// Belongs to user A: RLS plus the user_id filter make the assets query return no row for it.
const foreignAsset = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
// Exists for nobody.
const randomAsset = "5e1f0c2a-7d3b-4e9a-9c41-0f6b2d8e7a13";

const NOT_FOUND_BODY = JSON.stringify({ error: { code: "NOT_FOUND", message: "Asset not found" } });

type Mock = ReturnType<typeof createSupabaseMock>;

function mockWith(opts: {
  card?: unknown;
  assets?: { data: unknown; error: unknown };
  targets?: { data: unknown; error: unknown };
}): Mock {
  const m = createSupabaseMock({
    userId: userB,
    tableResults: {
      allocation_cards: { data: opts.card === undefined ? { id: cardId } : opts.card, error: null },
      assets: opts.assets ?? { data: [], error: null },
      allocation_targets: opts.targets ?? { data: [], error: null },
    },
  });
  mocks.factory = () => m;
  return m;
}

function putRequest(body: unknown): Request {
  return new Request("http://localhost/api/allocation-targets", {
    method: "PUT",
    headers: { Cookie: "sb-access-token=fake", "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

async function put(body: unknown): Promise<Response> {
  return PUT({ request: putRequest(body), cookies: createCookiesStub() } as never);
}

function targets(...ids: string[]) {
  return ids.map((asset_id, i) => ({ asset_id, target_pct: 10 * (i + 1) }));
}

function targetMethods(m: Mock): string[] {
  return (m.builders.get("allocation_targets")?.__recorded ?? []).map((c) => c.method);
}

function assetCalls(m: Mock) {
  return m.builders.get("assets")?.__recorded ?? [];
}

describe("PUT /api/allocation-targets asset ownership", () => {
  // C1
  it("answers 404 for an asset id the caller does not own and writes nothing", async () => {
    const m = mockWith({ assets: { data: [], error: null } });

    const response = await put({ card_id: cardId, targets: targets(foreignAsset) });

    expect(response.status).toBe(404);
    expect(await response.text()).toBe(NOT_FOUND_BODY);
    expect(targetMethods(m)).not.toContain("upsert");
    expect(targetMethods(m)).not.toContain("delete");
    expect(findCall(assetCalls(m), "eq", ["user_id", userB])).toBeDefined();
    expect(findCall(assetCalls(m), "in", ["id", [foreignAsset]])).toBeDefined();
  });

  // C2
  it("gives a foreign id and a never-existing id the same status and body", async () => {
    mockWith({ assets: { data: [], error: null } });
    const foreign = await put({ card_id: cardId, targets: targets(foreignAsset) });
    const foreignText = await foreign.text();

    mockWith({ assets: { data: [], error: null } });
    const random = await put({ card_id: cardId, targets: targets(randomAsset) });
    const randomText = await random.text();

    expect(foreign.status).toBe(404);
    expect(random.status).toBe(foreign.status);
    expect(randomText).toBe(foreignText);
    expect(foreignText).not.toContain(foreignAsset);
    expect(randomText).not.toContain(randomAsset);
  });

  // C2
  it("rejects a mixed payload of one owned and one foreign id with 404 and writes nothing", async () => {
    const m = mockWith({ assets: { data: [{ id: ownAsset }], error: null } });

    const response = await put({ card_id: cardId, targets: targets(ownAsset, foreignAsset) });

    expect(response.status).toBe(404);
    expect(await response.text()).toBe(NOT_FOUND_BODY);
    expect(targetMethods(m)).not.toContain("upsert");
    expect(targetMethods(m)).not.toContain("delete");
    expect(findCall(assetCalls(m), "in", ["id", [ownAsset, foreignAsset]])).toBeDefined();
  });

  // C3
  it("answers 500 FETCH_FAILED with generic text when the asset query fails, and writes nothing", async () => {
    const sentinel = "SENTINEL_DB_TEXT relation assets leaked";
    const m = mockWith({ assets: { data: null, error: { message: sentinel } } });

    const response = await put({ card_id: cardId, targets: targets(ownAsset) });

    expect(response.status).toBe(500);
    const text = await response.text();
    expect(JSON.parse(text)).toEqual({
      error: { code: "FETCH_FAILED", message: "Could not load data. Please try again." },
    });
    expect(text).not.toContain("SENTINEL_DB_TEXT");
    expect(targetMethods(m)).not.toContain("upsert");
    expect(targetMethods(m)).not.toContain("delete");
  });

  // C4 (a)
  it("saves when every asset is the caller's: upsert stamped with caller and card, then delete-missing", async () => {
    const saved = [{ id: "row-1" }];
    const m = mockWith({
      assets: { data: [{ id: ownAsset2 }, { id: ownAsset }], error: null },
      targets: { data: saved, error: null },
    });

    const response = await put({ card_id: cardId, targets: targets(ownAsset, ownAsset2) });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: saved });
    expect(targetMethods(m)).toEqual(["upsert", "select", "delete", "eq", "not"]);
    const upsert = findCall(m.builders.get("allocation_targets")?.__recorded ?? [], "upsert", [
      [
        { user_id: userB, card_id: cardId, asset_id: ownAsset, target_pct: 10 },
        { user_id: userB, card_id: cardId, asset_id: ownAsset2, target_pct: 20 },
      ],
      { onConflict: "card_id,asset_id" },
    ]);
    expect(upsert).toBeDefined();
    const recorded = m.builders.get("allocation_targets")?.__recorded ?? [];
    expect(findCall(recorded, "eq", ["card_id", cardId])).toBeDefined();
    expect(findCall(recorded, "not", ["asset_id", "in", `(${ownAsset},${ownAsset2})`])).toBeDefined();
  });

  // C4 (b)
  it("checks the card first: a foreign card is 404 Card not found and no asset query runs", async () => {
    const m = mockWith({ card: null, assets: { data: [{ id: ownAsset }], error: null } });

    const response = await put({ card_id: cardId, targets: targets(ownAsset) });

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: { code: "NOT_FOUND", message: "Card not found" } });
    expect(assetCalls(m)).toEqual([]);
    expect(targetMethods(m)).toEqual([]);
  });

  // C4 (c)
  it("clears the card on an empty targets array without an asset query", async () => {
    const m = mockWith({});

    const response = await put({ card_id: cardId, targets: [] });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: [] });
    expect(assetCalls(m)).toEqual([]);
    expect(targetMethods(m)).toEqual(["delete", "eq"]);
    expect(findCall(m.builders.get("allocation_targets")?.__recorded ?? [], "eq", ["card_id", cardId])).toBeDefined();
  });

  // C4 (d)
  it.each([
    ["invalid JSON", "{not json", "Request body must be valid JSON"],
    ["a non-object body", JSON.stringify(42), "Request body must be an object with card_id and targets"],
    ["a non-UUID card_id", { card_id: "card-1", targets: [] }, "card_id must be a valid UUID"],
    ["non-array targets", { card_id: cardId, targets: {} }, "targets must be an array of { asset_id, target_pct }"],
    [
      "a non-object target",
      { card_id: cardId, targets: [1] },
      "Each target must be an object with asset_id and target_pct",
    ],
    [
      "an empty asset_id",
      { card_id: cardId, targets: [{ asset_id: "", target_pct: 1 }] },
      "asset_id must be a non-empty string",
    ],
    [
      "a non-UUID asset_id",
      { card_id: cardId, targets: [{ asset_id: "asset-1", target_pct: 1 }] },
      "asset_id must be a valid UUID",
    ],
    [
      "a non-numeric target_pct",
      { card_id: cardId, targets: [{ asset_id: ownAsset, target_pct: "5" }] },
      "target_pct must be a finite number",
    ],
    [
      "an out-of-range target_pct",
      { card_id: cardId, targets: [{ asset_id: ownAsset, target_pct: 101 }] },
      "target_pct must be between 0 and 100",
    ],
    [
      "a duplicate asset_id",
      {
        card_id: cardId,
        targets: [
          { asset_id: ownAsset, target_pct: 1 },
          { asset_id: ownAsset, target_pct: 2 },
        ],
      },
      `Duplicate asset_id in payload: ${ownAsset}`,
    ],
  ])("keeps the 400 for %s", async (_label, body, message) => {
    const m = mockWith({ assets: { data: [{ id: ownAsset }], error: null } });

    const response = await put(body);

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: { code: "VALIDATION_ERROR", message } });
    expect(assetCalls(m)).toEqual([]);
    expect(targetMethods(m)).toEqual([]);
  });
});
