import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { createCookiesStub } from "@/test-utils/supabase-mock";

const mocks: { client: unknown } = vi.hoisted(() => ({ client: null }));

vi.mock("@/lib/supabase", () => ({
  createClient: () => mocks.client,
}));

import { POST } from "@/pages/api/auth/signin";

const EMAIL = "victim@example.com";

function call(): Promise<Response> {
  const body = new FormData();
  body.set("email", EMAIL);
  body.set("password", "hunter2-secret");
  return POST({
    request: new Request("http://localhost/api/auth/signin", { method: "POST", body }),
    cookies: createCookiesStub(),
    redirect: (p: string) => new Response(null, { status: 302, headers: { Location: p } }),
  } as never) as Promise<Response>;
}

let spy: MockInstance<typeof console.error>;
beforeEach(() => {
  spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  spy.mockRestore();
});

describe("POST /api/auth/signin", () => {
  const cases = [
    { code: "invalid_credentials", message: "MSG-ONE Invalid login credentials" },
    { code: "email_not_confirmed", message: "MSG-TWO Email not confirmed" },
    { code: "over_request_rate_limit", message: "MSG-THREE Too many requests" },
  ];

  it("redirects every auth error to the same generic location, without its message", async () => {
    const locations: string[] = [];
    for (const c of cases) {
      mocks.client = {
        auth: { signInWithPassword: vi.fn().mockResolvedValue({ error: { ...c, status: 400, name: "AuthApiError" } }) },
      };
      const res = await call();
      const loc = res.headers.get("Location") ?? "";
      locations.push(loc);
      expect(loc).not.toContain(c.message);
      expect(decodeURIComponent(loc)).not.toContain("MSG-");
    }
    expect(new Set(locations)).toEqual(new Set(["/auth/signin?error=invalid_credentials"]));
  });

  it("never logs the email or password", async () => {
    mocks.client = {
      auth: {
        signInWithPassword: vi
          .fn()
          .mockResolvedValue({ error: { code: "invalid_credentials", message: "x", status: 400 } }),
      },
    };
    await call();
    expect(spy).toHaveBeenCalled();
    const logged = JSON.stringify(spy.mock.calls);
    expect(logged).not.toContain(EMAIL);
    expect(logged).not.toContain("hunter2-secret");
  });

  it("redirects to / on success", async () => {
    mocks.client = { auth: { signInWithPassword: vi.fn().mockResolvedValue({ error: null }) } };
    const res = await call();
    expect(res.headers.get("Location")).toBe("/");
    expect(spy).not.toHaveBeenCalled();
  });

  it("redirects to not_configured when no client", async () => {
    mocks.client = null;
    const res = await call();
    expect(res.headers.get("Location")).toBe("/auth/signin?error=not_configured");
  });
});
