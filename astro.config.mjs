// @ts-check
import { defineConfig, envField } from "astro/config";

import react from "@astrojs/react";
import sitemap from "@astrojs/sitemap";
import tailwindcss from "@tailwindcss/vite";
import cloudflare from "@astrojs/cloudflare";
import pwa from "./src/integrations/pwa";
import { CSP_BASE_DIRECTIVES, HEAD_SCRIPT_HASH, STYLE_ORIGIN } from "./src/lib/security-headers";

// https://astro.build/config
export default defineConfig({
  output: "server",
  compressHTML: true,
  integrations: [react(), sitemap(), pwa()],
  vite: {
    plugins: [tailwindcss()],
  },
  // The adapter always adds a public /_image route. By default anyone can have it
  // resize our images on request; "passthrough" returns the file as it is (NB-1178).
  adapter: cloudflare({ imageService: "passthrough" }),
  // CSP for SSR pages, sent as a header (NB-1052). Astro hashes its own
  // scripts and styles; HEAD_SCRIPT_HASH covers the is:inline head script.
  // Non-page responses and static assets: src/lib/security-headers.ts.
  security: {
    csp: {
      directives: [...CSP_BASE_DIRECTIVES],
      scriptDirective: { hashes: [HEAD_SCRIPT_HASH] },
      styleDirective: {
        // React and Recharts set style="" attributes; element styles stay hash-only.
        resources: ["'self'", STYLE_ORIGIN, { resource: "'unsafe-inline'", kind: "attribute" }],
      },
    },
  },
  env: {
    schema: {
      SUPABASE_URL: envField.string({ context: "server", access: "secret", optional: true }),
      SUPABASE_KEY: envField.string({ context: "server", access: "secret", optional: true }),
      SUPABASE_SECRET_KEY: envField.string({ context: "server", access: "secret", optional: true }),
      COINGECKO_API_KEY: envField.string({ context: "server", access: "secret", optional: true }),
      METALS_API_KEY: envField.string({ context: "server", access: "secret", optional: true }),
    },
  },
});
