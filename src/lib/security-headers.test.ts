import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CSP_BASE_DIRECTIVES,
  FALLBACK_CSP,
  HEAD_SCRIPT_HASH,
  SECURITY_HEADERS,
  withSecurityHeaders,
} from "./security-headers";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const sha256 = (text: string) => `sha256-${createHash("sha256").update(text, "utf8").digest("base64")}`;

function expectAllHeaders(response: Response): void {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    expect(response.headers.get(name)).toBe(value);
  }
  expect(response.headers.get("Content-Security-Policy")).toBeTruthy();
}

describe("withSecurityHeaders", () => {
  it("sets the headers and the fallback CSP on a next() response", () => {
    const response = withSecurityHeaders(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    expectAllHeaders(response);
    expect(response.headers.get("Content-Security-Policy")).toBe(FALLBACK_CSP);
    expect(response.headers.get("X-Frame-Options")).toBe("DENY");
    expect(response.headers.get("Strict-Transport-Security")).toBe("max-age=31536000");
  });

  it("keeps a CSP the page already carries (Astro's hashed policy)", () => {
    const page = new Response("<html></html>", {
      headers: { "content-security-policy": "script-src 'self' 'sha256-x'" },
    });
    expect(withSecurityHeaders(page).headers.get("Content-Security-Policy")).toBe("script-src 'self' 'sha256-x'");
  });

  it("sets the headers on a mutable redirect response (context.redirect)", () => {
    const redirect = new Response(null, { status: 302, headers: { Location: "/auth/signin" } });
    const response = withSecurityHeaders(redirect);
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("/auth/signin");
    expectAllHeaders(response);
  });

  it("copies a response whose headers are immutable instead of throwing", async () => {
    const immutable = Response.redirect("http://127.0.0.1/auth/signin", 302);
    expect(() => {
      immutable.headers.set("X-Probe", "1");
    }).toThrow();
    const response = withSecurityHeaders(immutable);
    expect(response).not.toBe(immutable);
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("http://127.0.0.1/auth/signin");
    expectAllHeaders(response);

    const body = withSecurityHeaders(Response.json({ ok: true }));
    expectAllHeaders(body);
    expect(await body.json()).toEqual({ ok: true });
  });
});

describe("CSP sources stay in sync", () => {
  it("HEAD_SCRIPT_HASH is the hash of the inline script in Layout.astro", () => {
    const scripts = [...read("src/layouts/Layout.astro").matchAll(/<script is:inline>([\s\S]*?)<\/script>/g)];
    expect(scripts).toHaveLength(1);
    expect(sha256(scripts[0][1])).toBe(HEAD_SCRIPT_HASH);
  });

  it("Layout.astro has no define:vars script (per-user text cannot be hashed)", () => {
    expect(read("src/layouts/Layout.astro")).not.toContain("define:vars");
  });

  it("public/_headers carries the same headers for every static asset", () => {
    const lines = read("public/_headers")
      .split("\n")
      .filter((line) => line.trim() !== "" && !line.startsWith("#"));
    expect(lines[0]).toBe("/*");
    const headers = new Map(
      lines.slice(1).map((line) => {
        const index = line.indexOf(":");
        return [line.slice(0, index).trim(), line.slice(index + 1).trim()] as const;
      }),
    );
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      expect(headers.get(name), name).toBe(value);
    }
    const offlineStyle = /<style>([\s\S]*?)<\/style>/.exec(read("public/offline.html"))?.[1] ?? "";
    expect(headers.get("Content-Security-Policy")).toBe(
      [...CSP_BASE_DIRECTIVES, "script-src 'self'", `style-src 'self' '${sha256(offlineStyle)}'`].join("; "),
    );
  });

  it("public/offline.html has no inline event handler and no javascript: URL", () => {
    const html = read("public/offline.html");
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
    expect(html).not.toMatch(/javascript:/i);
  });

  it("every <script> in public/offline.html is allowed by the _headers CSP", () => {
    const cspLine = read("public/_headers")
      .split("\n")
      .map((line) => line.trim())
      .find((line) => line.startsWith("Content-Security-Policy:"));
    expect(cspLine).toBeDefined();
    const scriptSrc =
      (cspLine ?? "")
        .slice("Content-Security-Policy:".length)
        .split(";")
        .map((directive) => directive.trim())
        .find((directive) => directive.startsWith("script-src ")) ?? "";
    expect(scriptSrc).not.toBe("");

    const scripts = [...read("public/offline.html").matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi)];
    expect(scripts.length).toBeGreaterThanOrEqual(1);
    for (const [, attrs, body] of scripts) {
      const src = /\ssrc\s*=\s*["']([^"']*)["']/i.exec(attrs)?.[1];
      if (src === undefined) {
        expect(scriptSrc, "inline script hash").toContain(`'${sha256(body)}'`);
      } else {
        expect(src.startsWith("/") && !src.startsWith("//"), `${src} is same-origin`).toBe(true);
        expect(existsSync(new URL(`../../public${src}`, import.meta.url)), `${src} exists`).toBe(true);
      }
    }
  });
});
