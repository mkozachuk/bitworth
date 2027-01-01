import { test, expect } from "@playwright/test";

// NB-1178: the Cloudflare adapter always adds a public /_image route. It must
// hand out our own files as they are, never resize or convert them on request.

const ICON = "/icons/icon-192.png";

test("signed out: /_image returns the original file, not a resized or converted one", async ({ request }) => {
  const original = await request.get(ICON, { maxRedirects: 0 });
  expect(original.status()).toBe(200);
  expect(original.headers()["content-type"]).toBe("image/png");
  const originalBytes = await original.body();

  const response = await request.get(`/_image?href=${ICON}&w=32&f=webp`, { maxRedirects: 0 });
  expect(response.status()).toBe(200);
  // Soft: a red run reports both the type and the size it got.
  expect.soft(response.headers()["content-type"]).toBe("image/png");
  const bytes = await response.body();
  expect.soft(bytes.length).toBe(originalBytes.length);
  expect(bytes.equals(originalBytes), "same bytes as the file served directly").toBe(true);
});
