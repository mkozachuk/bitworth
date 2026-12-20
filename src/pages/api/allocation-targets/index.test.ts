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
            allocation_targets: { data: null, error: dbError },
          },
        });
      const response = await PUT({
        request: new Request("http://localhost/api/allocation-targets", {
          method: "PUT",
          headers: { Cookie: "sb-access-token=fake", "Content-Type": "application/json" },
          body: JSON.stringify({
            card_id: cardId,
            targets: [{ asset_id: "22222222-2222-4222-8222-222222222222", target_pct: 50 }],
          }),
        }),
        cookies: createCookiesStub(),
      } as never);
      await expectDbErrorHidden(response, "UPDATE_FAILED", "Could not save changes. Please try again.", spy);
    } finally {
      spy.mockRestore();
    }
  });
});
