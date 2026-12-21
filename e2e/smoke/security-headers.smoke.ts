import { test, expect, type APIRequestContext, type APIResponse, type Page } from "@playwright/test";
import { signInAs, waitForHydration } from "./session.ts";

// NB-1052 (audit F5): security headers on every response class, and an
// enforced CSP that the whole page set renders under with zero violations.
// Header values are spelled out here, not imported, so a drifted constant in
// src/lib/security-headers.ts or public/_headers fails this spec.

const EXPECTED: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-frame-options": "DENY",
  "strict-transport-security": "max-age=31536000",
};
const CSP_REQUIRED = [
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "object-src 'none'",
  "form-action 'self'",
  "default-src 'self'",
];

/** An asset id present in every smoke scenario (fixtures.ts, "Smoke Ethereum"). */
const ASSET_ID = "20000000-0000-4000-8000-000000000002";
const NOT_FOUND = "/no-such-page-nb1052";

function directives(csp: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const part of csp.split(";")) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (name) map.set(name.toLowerCase(), values);
  }
  return map;
}

/** Soft assertions: one run reports every response class that misses a header. */
function expectSecurityHeaders(response: APIResponse, label: string): void {
  const headers = response.headers();
  for (const [name, value] of Object.entries(EXPECTED)) {
    expect.soft(headers[name], `${label}: ${name}`).toBe(value);
  }
  const csp = headers["content-security-policy"] ?? "";
  const parsed = directives(csp);
  for (const required of CSP_REQUIRED) {
    const [name, value] = required.split(" ");
    expect.soft(parsed.get(name), `${label}: CSP ${required}`).toEqual([value]);
  }
}

async function get(request: APIRequestContext, url: string): Promise<APIResponse> {
  return request.get(url, { maxRedirects: 0 });
}

test.describe("C1/C3 every response class carries the security headers", () => {
  test("signed out: pages, redirect, API, 404 and static assets", async ({ request }) => {
    const root = await get(request, "/");
    expect(root.status()).toBe(200);
    expectSecurityHeaders(root, "(a) /");

    const redirect = await get(request, "/dashboard");
    expect(redirect.status()).toBe(302);
    expect(redirect.headers().location).toBe("/auth/signin");
    expectSecurityHeaders(redirect, "(c) /dashboard signed out");

    const rates = await get(request, "/api/rates");
    expect(rates.status()).toBe(200);
    expect(rates.headers()["content-type"]).toContain("application/json");
    expectSecurityHeaders(rates, "(d) /api/rates");

    const assets = await get(request, "/api/assets");
    expect(assets.status()).toBe(401);
    expectSecurityHeaders(assets, "(e) /api/assets signed out");

    const missing = await get(request, NOT_FOUND);
    expect(missing.status()).toBe(404);
    expectSecurityHeaders(missing, "(k) 404");

    // A real chunk: the sign-in page's island scripts live under /_astro/.
    const signin = await (await get(request, "/auth/signin")).text();
    const chunk = /\/_astro\/[\w.-]+\.js/.exec(signin)?.[0];
    expect(chunk, "a /_astro/*.js chunk on /auth/signin").toBeTruthy();
    for (const [label, url] of [
      ["(f) chunk", chunk ?? ""],
      ["(g) favicon", "/favicon.png"],
      ["(h) manifest", "/manifest.webmanifest"],
      ["(i) offline.html", "/offline.html"],
      ["(j) sw.js", "/sw.js"],
    ] as const) {
      const response = await get(request, url);
      expect(response.status(), label).toBeLessThan(400);
      expectSecurityHeaders(response, label);
    }
  });

  test("signed in: /dashboard", async ({ context, baseURL }) => {
    await signInAs(context, "fresh", baseURL ?? "");
    const dashboard = await get(context.request, "/dashboard");
    expect(dashboard.status()).toBe(200);
    expectSecurityHeaders(dashboard, "(b) /dashboard signed in");
  });

  test("C4 /_headers itself is not served", async ({ request }) => {
    const response = await get(request, "/_headers");
    expect(response.status()).not.toBe(200);
    expect(await response.text()).not.toContain("X-Content-Type-Options");
  });
});

test("C2 document CSP: no unsafe script sources, only the font origins", async ({ context, baseURL }) => {
  await signInAs(context, "fresh", baseURL ?? "");
  for (const url of ["/", "/auth/signin", "/dashboard"]) {
    const response = await get(context.request, url);
    expect(response.status(), url).toBe(200);
    // SSR pages get the policy as a header only; a <meta> policy would intersect with it.
    expect(await response.text(), url).not.toMatch(/http-equiv=["']?content-security-policy/i);
    const parsed = directives(response.headers()["content-security-policy"] ?? "");

    const scriptSrc = parsed.get("script-src") ?? [];
    expect(scriptSrc, url).toContain("'self'");
    for (const value of scriptSrc) {
      expect(
        ["'self'", "'strict-dynamic'"].includes(value) || /^'sha(256|384|512)-/.test(value),
        `${url} script-src ${value}`,
      ).toBe(true);
    }
    expect(parsed.has("script-src-elem"), url).toBe(false);
    expect(parsed.has("script-src-attr"), url).toBe(false);

    const styleSrc = parsed.get("style-src") ?? [];
    expect(styleSrc, url).not.toContain("'unsafe-inline'");
    expect(
      styleSrc.filter((v) => /^https?:/.test(v)),
      url,
    ).toEqual(["https://fonts.googleapis.com"]);
    expect(parsed.get("font-src"), url).toEqual(["'self'", "https://fonts.gstatic.com"]);
    for (const name of ["connect-src", "worker-src", "manifest-src"]) {
      expect(parsed.get(name), `${url} ${name}`).toEqual(["'self'"]);
    }
    // data: is needed by the paper-texture SVG in global.css (measured by C5).
    expect(parsed.get("img-src"), url).toEqual(["'self'", "data:"]);
  }
});

interface Violation {
  directive: string;
  blocked: string;
  source: string;
}

async function trackViolations(page: Page): Promise<() => Promise<string[]>> {
  const consoleHits: string[] = [];
  page.on("console", (message) => {
    if (/Content Security Policy|Refused to/i.test(message.text())) consoleHits.push(message.text());
  });
  await page.addInitScript(() => {
    const store: Violation[] = [];
    (window as unknown as { __cspViolations: Violation[] }).__cspViolations = store;
    document.addEventListener("securitypolicyviolation", (event) => {
      store.push({ directive: event.effectiveDirective, blocked: event.blockedURI, source: event.sourceFile });
    });
  });
  return async () => {
    const events = await page.evaluate(
      () => (window as unknown as { __cspViolations?: Violation[] }).__cspViolations ?? [],
    );
    return [...events.map((v) => `${page.url()} ${v.directive} ${v.blocked} ${v.source}`), ...consoleHits];
  };
}

test.describe("C5 zero CSP violations across the page set", () => {
  test("signed out pages", async ({ page }) => {
    const violations = await trackViolations(page);
    const found: string[] = [];
    for (const url of ["/", "/auth/signin", "/auth/signup", "/auth/confirm-email", "/offline", NOT_FOUND]) {
      await page.goto(url, { waitUntil: "networkidle" });
      found.push(...(await violations()));
    }
    expect(found).toEqual([]);
  });

  test("signed in pages, island hydration, service worker, stored dark theme", async ({ browser, baseURL }) => {
    // Light system scheme: the dark class can only come from the stored preference.
    const context = await browser.newContext({ baseURL, colorScheme: "light" });
    const page = await context.newPage();
    await signInAs(context, "dark", baseURL ?? "");
    const violations = await trackViolations(page);
    const found: string[] = [];

    await page.goto("/dashboard", { waitUntil: "networkidle" });
    await expect(page.locator("html")).toHaveClass(/(^|\s)dark(\s|$)/);
    // An island hydrated: the asset-trends toggle (React state) flips its label.
    const toggle = page.getByRole("button", { name: "Show asset trends" });
    await waitForHydration(toggle);
    await toggle.click();
    await expect(page.getByRole("button", { name: "Hide asset trends" })).toBeVisible();
    const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope);
    expect(new URL(scope).pathname).toBe("/");
    found.push(...(await violations()));

    for (const url of [
      "/dashboard/assets",
      "/dashboard/assets/new",
      `/dashboard/assets/${ASSET_ID}/edit`,
      "/dashboard/balancer",
      "/dashboard/fire",
      "/dashboard/forecast",
      "/dashboard/goals",
      "/dashboard/settings",
    ]) {
      const response = await page.goto(url, { waitUntil: "networkidle" });
      expect(response?.status(), url).toBe(200);
      found.push(...(await violations()));
    }
    expect(found).toEqual([]);
    await context.close();
  });

  test("system theme without a stored preference stays light", async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, colorScheme: "light" });
    const page = await context.newPage();
    await signInAs(context, "fresh", baseURL ?? "");
    await page.goto("/dashboard");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "system");
    await expect(page.locator("html")).not.toHaveClass(/(^|\s)dark(\s|$)/);
    await context.close();
  });
});
