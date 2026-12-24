import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { basename, join, relative } from "node:path";

// Astro turns every .ts/.js/.astro file under src/pages into a production route
// unless its name (or a parent folder's) starts with `_` or `.`. A test file
// left there without the prefix ships to production as a route.

const PAGES_ROOT = join(process.cwd(), "src/pages");
const TEST_NAME = /\.(test|spec)\./;
const TEST_IMPORT = /(?:\bfrom|\bimport|\brequire)\s*\(?\s*["'](?:vitest|(?:[^"']*\/)?test-utils)[/"']/;

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    // Same skips as Astro, which makes one exception for `.well-known`.
    if (entry.startsWith("_") || (entry.startsWith(".") && entry !== ".well-known")) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (/\.(ts|js|astro)$/.test(entry)) out.push(full);
  }
  return out;
}

describe("src/pages routes", () => {
  const routes = walk(PAGES_ROOT);

  it("sees at least one route (an empty walk is a test bug, not a pass)", () => {
    expect(routes.length).toBeGreaterThan(0);
  });

  it("builds no test code as a route", () => {
    const offenders = routes.flatMap((full) => {
      const why: string[] = [];
      if (TEST_NAME.test(basename(full))) why.push("is named like a test");
      if (TEST_IMPORT.test(readFileSync(full, "utf8"))) why.push("imports vitest or test-utils");
      return why.length ? [`${relative(process.cwd(), full)}: ${why.join(", ")}`] : [];
    });

    expect(
      offenders,
      `Test code would ship as a route. Put \`_\` in front of the file name:\n${offenders.join("\n")}`,
    ).toEqual([]);
  });
});
