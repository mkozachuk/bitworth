import { describe, expect, it } from "vitest";
import {
  ASSET_AMOUNT_MAX,
  ASSET_CATEGORY_ID_MAX,
  ASSET_CURRENCIES,
  ASSET_NAME_MAX,
  ASSET_NOTES_MAX,
  ASSET_QUANTITY_MAX,
  validateAssetFields,
} from "./asset-validation";

const base = { name: "Test", amount: "100", currency: "USD", category_id: "cash" };

function form(fields: Record<string, string | File>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}

function create(extra: Record<string, string | File> = {}) {
  return validateAssetFields(form({ ...base, ...extra }), "create");
}

function ok(result: ReturnType<typeof create>) {
  if (!result.ok) throw new Error(`expected ok, got: ${result.message}`);
  return result.values;
}

function message(result: ReturnType<typeof create>) {
  if (result.ok) throw new Error("expected failure");
  return result.message;
}

describe("limits", () => {
  it("exports the agreed values", () => {
    expect([ASSET_NAME_MAX, ASSET_NOTES_MAX, ASSET_CATEGORY_ID_MAX, ASSET_AMOUNT_MAX, ASSET_QUANTITY_MAX]).toEqual([
      100, 2000, 64, 1e15, 1e15,
    ]);
    expect([...ASSET_CURRENCIES]).toEqual(["PLN", "USD", "EUR"]);
  });
});

describe("required fields", () => {
  it.each(["name", "amount", "currency", "category_id"])("create: absent %s -> required message", (field) => {
    const fields: Record<string, string> = Object.fromEntries(Object.entries(base).filter(([k]) => k !== field));
    expect(message(validateAssetFields(form(fields), "create"))).toBe(
      "name, amount, currency, and category_id are required",
    );
  });
  it.each(["name", "amount", "currency", "category_id"])("create: empty %s -> required message", (field) => {
    expect(message(create({ [field]: "  " }))).toBe("name, amount, currency, and category_id are required");
  });
  it.each(["name", "amount", "currency", "category_id"])("update: present-but-empty %s names the field", (field) => {
    const r = validateAssetFields(form({ [field]: "" }), "update");
    expect(message(r)).toContain(field);
  });
  it("update: an empty form is ok with no values", () => {
    expect(ok(validateAssetFields(form({}), "update"))).toEqual({});
  });
  it("update: only present keys appear in values", () => {
    expect(ok(validateAssetFields(form({ notes: "hi" }), "update"))).toEqual({ notes: "hi" });
  });
  it("a File value is refused and names the field", () => {
    expect(message(create({ name: new File(["x"], "x.txt") }))).toContain("name");
    expect(message(create({ notes: new File(["x"], "x.txt") }))).toContain("notes");
  });
});

describe("name", () => {
  it("accepts 100 and stores trimmed", () => {
    expect(ok(create({ name: ` ${"x".repeat(100)} ` })).name).toBe("x".repeat(100));
  });
  it("rejects 101", () => {
    expect(message(create({ name: "x".repeat(101) }))).toBe("name must be at most 100 characters");
  });
});

describe("notes", () => {
  it("accepts 2000", () => {
    expect(ok(create({ notes: "n".repeat(2000) })).notes).toHaveLength(2000);
  });
  it("rejects 2001", () => {
    expect(message(create({ notes: "n".repeat(2001) }))).toContain("notes");
  });
  it('maps "" to null and does not trim otherwise', () => {
    expect(ok(create({ notes: "" })).notes).toBeNull();
    expect(ok(create({ notes: " a " })).notes).toBe(" a ");
  });
});

describe("category_id", () => {
  it("accepts 64, rejects 65", () => {
    expect(ok(create({ category_id: "c".repeat(64) })).category_id).toHaveLength(64);
    expect(message(create({ category_id: "c".repeat(65) }))).toContain("category_id");
  });
});

describe("amount", () => {
  it.each(["0", "1000000000000000", "1.00", "12.5", " 7 ", "1e2"])("accepts %s", (amount) => {
    expect(ok(create({ amount })).amount).toBe(Number(amount.trim()));
  });
  it.each(["1000000000000001", "1e16", "1.005", "-1", "12abc", "Infinity", "NaN", "abc"])("rejects %s", (amount) => {
    expect(message(create({ amount }))).toContain("amount");
  });
});

describe("quantity", () => {
  it("absent -> key absent", () => {
    expect(ok(create())).not.toHaveProperty("quantity");
  });
  it('"" -> null', () => {
    expect(ok(create({ quantity: " " })).quantity).toBeNull();
  });
  it.each(["0", "1000000000000000", "0.00000001", "1e-7"])("accepts %s", (quantity) => {
    expect(ok(create({ quantity })).quantity).toBe(Number(quantity));
  });
  it.each(["1000000000000001", "-0.5", "abc", "Infinity", "12abc"])("rejects %s", (quantity) => {
    expect(message(create({ quantity }))).toContain("quantity");
  });
});

describe("currency", () => {
  it.each(["PLN", "USD", "EUR"])("accepts %s", (currency) => {
    expect(ok(create({ currency })).currency).toBe(currency);
  });
  it.each(["XXX", "usd", "USD "])("rejects %j", (currency) => {
    expect(message(create({ currency }))).toBe("currency must be one of PLN, USD, EUR");
  });
});

describe("symbols", () => {
  it.each(["crypto_symbol", "metal_symbol"])("%s: 15 ok, 16 rejected, '' -> null, no trimming", (field) => {
    expect(ok(create({ [field]: "A".repeat(15) }))[field as "crypto_symbol"]).toBe("A".repeat(15));
    expect(message(create({ [field]: "A".repeat(16) }))).toContain(field);
    expect(ok(create({ [field]: "" }))[field as "crypto_symbol"]).toBeNull();
    expect(message(create({ [field]: "B TC" }))).toContain(field);
    expect(message(create({ [field]: " BTC" }))).toContain(field);
    expect(message(create({ [field]: "<script>" }))).toContain(field);
  });
});

describe("number grammar (NB-1059)", () => {
  const rejected = [
    "0x10",
    "0X1F",
    "0b1",
    "0o7",
    "+5",
    "1.",
    "1 2",
    "1_000",
    "1,5",
    "Infinity",
    "-Infinity",
    "NaN",
    "--1",
    "1e",
    "e3",
    ".",
    "-",
    "\u0661\u0662",
  ];
  it.each(rejected)("amount rejects %j", (v) => {
    expect(message(create({ amount: v }))).toBe("amount must be a number");
  });
  it.each(rejected)("quantity rejects %j", (v) => {
    expect(message(create({ quantity: v }))).toBe("quantity must be a number");
  });

  it.each([
    ["0", 0],
    ["12", 12],
    ["12.5", 12.5],
    ["0.01", 0.01],
    [".5", 0.5],
    ["-0", -0],
    ["1e3", 1000],
    ["1000000000000000", 1e15],
    [" 12 ", 12],
  ])("amount accepts %j -> %j", (v, expected) => {
    expect(ok(create({ amount: v })).amount).toBe(expected);
  });
  it.each([
    ["0", 0],
    ["12", 12],
    ["12.5", 12.5],
    ["0.01", 0.01],
    [".5", 0.5],
    ["-0", -0],
    ["1e3", 1000],
    ["1e-8", 1e-8],
    ["1000000000000000", 1e15],
    [" 12 ", 12],
  ])("quantity accepts %j -> %j", (v, expected) => {
    expect(ok(create({ quantity: v })).quantity).toBe(expected);
  });
});
