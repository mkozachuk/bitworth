import { describe, expect, it, vi } from "vitest";
import { createSupabaseMock, createCookiesStub } from "@/test-utils/supabase-mock";

// /api/backup/import must satisfy the project API-auth contract (401 when
// unauthenticated) and pin the import-specific guarantees: mode validation,
// version rejection, unknown-category rejection (with `context` AND no RPC
// call — nothing written unless the whole envelope validates), and the success
// path that calls `restore_backup` with the prepared payload.

const mocks = vi.hoisted(() => {
  return { factory: () => null as unknown as ReturnType<typeof createSupabaseMock> };
});

vi.mock("@/lib/supabase", () => ({
  createClient: () => mocks.factory().client,
}));

import { POST } from "@/pages/api/backup/import";

const userA = "user-A";

// A minimal but structurally-valid envelope. `category_id` values must be in
// the mocked asset_categories set. `mode` rides on the top-level body alongside
// the envelope fields (the UI posts `{ ...parsedJson, mode }`).
function validBody(mode: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    app: "bitworth",
    schemaVersion: 1,
    exportedAt: "2026-01-01T00:00:00.000Z",
    mode,
    data: {
      user_preferences: [],
      assets: [
        {
          id: "asset-a",
          user_id: userA,
          category_id: "cash",
          name: "Checking",
          amount: 500,
          currency: "USD",
        },
      ],
      snapshots: [
        {
          id: "snap-1",
          user_id: userA,
          total_net_worth: 500,
          display_currency: "USD",
          source: "manual",
        },
      ],
      snapshot_items: [
        {
          id: "item-1",
          snapshot_id: "snap-1",
          category_id: "cash",
          name: "Checking",
          original_amount: 500,
          original_currency: "USD",
          converted_amount: 500,
          display_currency: "USD",
        },
      ],
    },
    ...overrides,
  };
}

function authedMock() {
  return createSupabaseMock({
    userId: userA,
    tableResults: {
      asset_categories: { data: [{ id: "cash" }], error: null },
    },
  });
}

function makeRequest(body: unknown): Request {
  return new Request("http://localhost/api/backup/import", {
    method: "POST",
    headers: { Cookie: "sb-access-token=fake", "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function rpcCall(m: ReturnType<typeof createSupabaseMock>) {
  return m.recorded.find((c) => c.method === "rpc");
}

describe("POST /api/backup/import", () => {
  it("returns 401 when unauthenticated", async () => {
    const m = createSupabaseMock({ userId: null });
    mocks.factory = () => m;

    const response = await POST({ request: makeRequest(validBody("replace")), cookies: createCookiesStub() } as never);
    expect(response.status).toBe(401);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe("UNAUTHORIZED");
  });

  it("calls supabase.auth.getUser()", async () => {
    const m = authedMock();
    const spy = vi.spyOn(m.client.auth, "getUser");
    mocks.factory = () => m;

    await POST({ request: makeRequest(validBody("replace")), cookies: createCookiesStub() } as never);
    expect(spy).toHaveBeenCalled();
  });

  it("returns 400 when mode is missing", async () => {
    const m = authedMock();
    mocks.factory = () => m;

    const body = validBody("replace");
    delete body.mode;
    const response = await POST({ request: makeRequest(body), cookies: createCookiesStub() } as never);
    expect(response.status).toBe(400);
    const json = (await response.json()) as { error: { code: string } };
    expect(json.error.code).toBe("VALIDATION_ERROR");
    expect(rpcCall(m)).toBeUndefined();
  });

  it("returns 400 when mode is invalid", async () => {
    const m = authedMock();
    mocks.factory = () => m;

    const response = await POST({ request: makeRequest(validBody("wipe")), cookies: createCookiesStub() } as never);
    expect(response.status).toBe(400);
    const json = (await response.json()) as { error: { code: string } };
    expect(json.error.code).toBe("VALIDATION_ERROR");
    expect(rpcCall(m)).toBeUndefined();
  });

  it("returns 400 on a newer schemaVersion and does not call the RPC", async () => {
    const m = authedMock();
    mocks.factory = () => m;

    const response = await POST({
      request: makeRequest(validBody("replace", { schemaVersion: 99 })),
      cookies: createCookiesStub(),
    } as never);
    expect(response.status).toBe(400);
    const json = (await response.json()) as { error: { code: string } };
    expect(json.error.code).toBe("UNSUPPORTED_VERSION");
    expect(rpcCall(m)).toBeUndefined();
  });

  it("returns 400 with context listing the unknown category_id and does not call the RPC", async () => {
    const m = authedMock();
    mocks.factory = () => m;

    const body = validBody("replace");
    (body.data as { assets: Record<string, unknown>[] }).assets[0].category_id = "bogus";
    const response = await POST({ request: makeRequest(body), cookies: createCookiesStub() } as never);
    expect(response.status).toBe(400);
    const json = (await response.json()) as { error: { code: string; context?: { unknownCategoryIds?: string[] } } };
    expect(json.error.code).toBe("UNKNOWN_CATEGORY");
    expect(json.error.context?.unknownCategoryIds).toContain("bogus");
    expect(rpcCall(m)).toBeUndefined();
  });

  it("returns 200 and calls restore_backup with the prepared payload on a valid file", async () => {
    const m = authedMock();
    mocks.factory = () => m;

    const response = await POST({ request: makeRequest(validBody("replace")), cookies: createCookiesStub() } as never);
    expect(response.status).toBe(200);

    const call = rpcCall(m);
    expect(call).toBeDefined();
    const [name, args] = (call?.args ?? []) as [string, { p_mode: string; p_data: Record<string, unknown[]> }];
    expect(name).toBe("restore_backup");
    expect(args.p_mode).toBe("replace");
    // prepareForImport strips ownership/id and remaps snapshot_items.snapshot_id
    // to the freshly-generated snapshots.id.
    expect(args.p_data.assets[0]).not.toHaveProperty("user_id");
    // assets carry a freshly generated id (allocation targets are remapped to it).
    expect((args.p_data.assets[0] as { id: string }).id).toMatch(/^[0-9a-f-]{36}$/);
    const newSnapshotId = (args.p_data.snapshots[0] as { id: string }).id;
    expect((args.p_data.snapshot_items[0] as { snapshot_id: string }).snapshot_id).toBe(newSnapshotId);
  });

  it("returns 500 RESTORE_FAILED when the RPC errors", async () => {
    const m = authedMock();
    m.client.rpc = () => Promise.resolve({ data: null, error: { message: "boom" } });
    mocks.factory = () => m;

    const response = await POST({ request: makeRequest(validBody("replace")), cookies: createCookiesStub() } as never);
    expect(response.status).toBe(500);
    const json = (await response.json()) as { error: { code: string; context?: unknown } };
    expect(json.error.code).toBe("RESTORE_FAILED");
    expect(json.error).not.toHaveProperty("context");
  });

  it("remaps allocation targets to the fresh asset and card ids in the RPC payload", async () => {
    const m = authedMock();
    mocks.factory = () => m;

    const body = validBody("merge", { schemaVersion: 3 });
    const data = body.data as Record<string, unknown[]>;
    data.allocation_cards = [{ id: "card-1", user_id: userA, name: "Core", position: 0 }];
    data.allocation_targets = [{ id: "t-1", user_id: userA, card_id: "card-1", asset_id: "asset-a", target_pct: 100 }];

    const response = await POST({ request: makeRequest(body), cookies: createCookiesStub() } as never);
    expect(response.status).toBe(200);
    const [, args] = (rpcCall(m)?.args ?? []) as [string, { p_mode: string; p_data: Record<string, unknown[]> }];
    expect(args.p_mode).toBe("merge");
    const asset = args.p_data.assets[0] as { id: string };
    const card = args.p_data.allocation_cards[0] as { id: string };
    const target = args.p_data.allocation_targets[0] as Record<string, unknown>;
    expect(asset.id).not.toBe("asset-a");
    expect(card.id).not.toBe("card-1");
    expect(target).toEqual({ card_id: card.id, asset_id: asset.id, target_pct: 100 });
  });

  it("returns 400 ORPHAN_ALLOCATION_TARGET for a target whose asset is not in the file, without calling the RPC", async () => {
    const m = authedMock();
    mocks.factory = () => m;

    const body = validBody("replace", { schemaVersion: 3 });
    const data = body.data as Record<string, unknown[]>;
    data.allocation_cards = [{ id: "card-1", name: "Core" }];
    data.allocation_targets = [{ card_id: "card-1", asset_id: "asset-elsewhere", target_pct: 50 }];

    const response = await POST({ request: makeRequest(body), cookies: createCookiesStub() } as never);
    expect(response.status).toBe(400);
    const json = (await response.json()) as { error: { code: string } };
    expect(json.error.code).toBe("ORPHAN_ALLOCATION_TARGET");
    expect(rpcCall(m)).toBeUndefined();
  });

  it("returns 400 ORPHAN_SNAPSHOT_ITEM for an item whose snapshot is not in the file, without calling the RPC", async () => {
    const m = authedMock();
    mocks.factory = () => m;

    // Merge mode is the dangerous one: the foreign id could be a live snapshot.
    const body = validBody("merge", { schemaVersion: 4 });
    const data = body.data as Record<string, unknown[]>;
    data.snapshot_items.push({ ...(data.snapshot_items[0] as Record<string, unknown>), snapshot_id: "snap-elsewhere" });

    const response = await POST({ request: makeRequest(body), cookies: createCookiesStub() } as never);
    expect(response.status).toBe(400);
    const json = (await response.json()) as { error: { code: string; context: unknown } };
    expect(json.error.code).toBe("ORPHAN_SNAPSHOT_ITEM");
    expect(json.error.context).toEqual({ table: "snapshot_items", orphanSnapshotItems: [{ index: 1 }] });
    expect(m.recorded.filter((c) => c.method === "rpc")).toHaveLength(0);
  });

  it("remaps asset tags to the fresh asset and tag ids in the RPC payload (schemaVersion 4)", async () => {
    const m = authedMock();
    mocks.factory = () => m;

    const body = validBody("merge", { schemaVersion: 4 });
    const data = body.data as Record<string, unknown[]>;
    data.tags = [{ id: "tag-1", user_id: userA, name: "Core", show_on_dashboard: true }];
    data.asset_tags = [{ asset_id: "asset-a", tag_id: "tag-1", user_id: userA }];

    const response = await POST({ request: makeRequest(body), cookies: createCookiesStub() } as never);
    expect(response.status).toBe(200);
    const [, args] = (rpcCall(m)?.args ?? []) as [string, { p_mode: string; p_data: Record<string, unknown[]> }];
    const asset = args.p_data.assets[0] as { id: string };
    const tag = args.p_data.tags[0] as Record<string, unknown>;
    expect(tag).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/) as unknown,
      name: "Core",
      show_on_dashboard: true,
    });
    expect(tag.id).not.toBe("tag-1");
    expect(args.p_data.asset_tags).toEqual([{ asset_id: asset.id, tag_id: tag.id }]);
  });

  it("returns 400 ORPHAN_ASSET_TAG for a link whose tag is not in the file, without calling the RPC", async () => {
    const m = authedMock();
    mocks.factory = () => m;

    const body = validBody("merge", { schemaVersion: 4 });
    const data = body.data as Record<string, unknown[]>;
    data.tags = [];
    data.asset_tags = [{ asset_id: "asset-a", tag_id: "tag-elsewhere" }];

    const response = await POST({ request: makeRequest(body), cookies: createCookiesStub() } as never);
    expect(response.status).toBe(400);
    const json = (await response.json()) as { error: { code: string; context: unknown } };
    expect(json.error.code).toBe("ORPHAN_ASSET_TAG");
    expect(json.error.context).toEqual({ table: "asset_tags", orphanAssetTags: [{ index: 0, missing: ["tag_id"] }] });
    expect(rpcCall(m)).toBeUndefined();
  });

  it("B1b: remaps snapshot tag_ids, drops a deleted tag's id and reports the count in the result", async () => {
    const m = authedMock();
    mocks.factory = () => m;

    const body = validBody("merge", { schemaVersion: 4 });
    const data = body.data as Record<string, unknown[]>;
    data.tags = [{ id: "tag-1", user_id: userA, name: "Core", show_on_dashboard: true }];
    const item = data.snapshot_items[0] as Record<string, unknown>;
    item.tag_ids = ["tag-deleted", "tag-1", "tag-also-deleted"];
    data.snapshot_items.push({ ...item, id: "item-2", tag_ids: null });

    const response = await POST({ request: makeRequest(body), cookies: createCookiesStub() } as never);
    expect(response.status).toBe(200);
    const json = (await response.json()) as { data: { mode: string; droppedTagIds: number } };
    expect(json.data).toEqual({ mode: "merge", droppedTagIds: 2 });

    const [, args] = (rpcCall(m)?.args ?? []) as [string, { p_data: Record<string, Record<string, unknown>[]> }];
    const tagId = args.p_data.tags[0].id;
    expect(args.p_data.snapshot_items.map((i) => i.tag_ids)).toEqual([[tagId], null]);
    // The payload carries table sections only: the count never reaches the RPC.
    expect(Object.keys(args.p_data)).not.toContain("droppedTagIds");
  });

  it("B1b: a file with no tag_ids anywhere reports droppedTagIds 0", async () => {
    const m = authedMock();
    mocks.factory = () => m;
    const response = await POST({ request: makeRequest(validBody("replace")), cookies: createCookiesStub() } as never);
    expect(response.status).toBe(200);
    const json = (await response.json()) as { data: { droppedTagIds: number } };
    expect(json.data.droppedTagIds).toBe(0);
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

describe("POST /api/backup/import (NB-1056)", () => {
  it("POST /api/backup/import hides DB error text (500 RESTORE_FAILED)", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const m = authedMock();
      m.client.rpc = () => Promise.resolve({ data: null, error: dbError });
      mocks.factory = () => m;
      const response = await POST({
        request: makeRequest(validBody("replace")),
        cookies: createCookiesStub(),
      } as never);
      await expectDbErrorHidden(response, "RESTORE_FAILED", "Failed to restore backup", spy);
    } finally {
      spy.mockRestore();
    }
  });
});
