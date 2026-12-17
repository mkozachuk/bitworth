// Security headers for every response the Worker produces (NB-1052, audit F5).
//
// Two places set headers, because Workers static assets never run the Worker:
//   - Worker responses (SSR pages, API routes, redirects, the 404 page) get
//     them from src/middleware.ts via withSecurityHeaders() below.
//   - Static assets (dist/client: /_astro/*, icons, manifest, offline.html,
//     sw.js) get them from public/_headers. security-headers.test.ts checks
//     that file against the constants here, so the two cannot drift.
//
// SSR pages carry the CSP that Astro renders (astro.config.mjs security.csp),
// which hashes Astro's own scripts and styles; it is built from
// CSP_BASE_DIRECTIVES too. Other Worker responses (redirects, JSON) get
// FALLBACK_CSP.

/** Directives shared by every policy. script-src and style-src are added per response type. */
export const CSP_BASE_DIRECTIVES = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  // data: for the paper-texture SVG in src/styles/global.css.
  "img-src 'self' data:",
  "font-src 'self' https://fonts.gstatic.com",
  "connect-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
] as const;

/**
 * sha256 of the one inline script in src/layouts/Layout.astro (theme + installed
 * flag). It reads per-user data from <html data-theme>, so its text is static.
 * Editing that script means updating this hash; security-headers.test.ts
 * fails until they match, and the CSP smoke spec would see the blocked script.
 */
export const HEAD_SCRIPT_HASH = "sha256-HvdoZdPt8dY574S7YLFE+iByDDtW0BumGsl4PuMDQqA=";

/** The only external stylesheet origin (Google Fonts CSS). */
export const STYLE_ORIGIN = "https://fonts.googleapis.com";

/**
 * CSP for Worker responses that Astro did not give a policy: redirects, API
 * JSON and Astro's built-in 404 page. That page carries one inline <style>
 * whose text belongs to Astro, so style-src allows inline styles here (no hash
 * in the directive, which would cancel it). script-src stays 'self' only.
 */
export const FALLBACK_CSP = [...CSP_BASE_DIRECTIVES, "script-src 'self'", "style-src 'self' 'unsafe-inline'"].join(
  "; ",
);

/** Headers set on every response, verbatim. */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "DENY",
  // One year, no includeSubDomains, no preload (spec NB-1052 D2).
  "Strict-Transport-Security": "max-age=31536000",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};

function apply(headers: Headers): void {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    headers.set(name, value);
  }
  if (!headers.has("Content-Security-Policy")) {
    headers.set("Content-Security-Policy", FALLBACK_CSP);
  }
}

/**
 * Adds the security headers to a response. Responses with immutable headers
 * (Response.redirect(), a fetched response) are copied first instead of
 * throwing.
 */
export function withSecurityHeaders(response: Response): Response {
  try {
    apply(response.headers);
    return response;
  } catch {
    const copy = new Response(response.body, response);
    apply(copy.headers);
    return copy;
  }
}
