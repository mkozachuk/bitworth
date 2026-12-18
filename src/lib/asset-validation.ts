// Server-side validation of asset create/edit form fields (NB-1053).
// Pure module: no server imports, because AssetForm imports the limits into
// the client bundle so the inputs and the API share one source of numbers.

export const ASSET_NAME_MAX = 100;
export const ASSET_NOTES_MAX = 2000;
export const ASSET_CATEGORY_ID_MAX = 64;
export const ASSET_AMOUNT_MAX = 1e15;
export const ASSET_QUANTITY_MAX = 1e15;
export const ASSET_CURRENCIES = ["PLN", "USD", "EUR"] as const;
export const ASSET_SYMBOL_RE = /^[A-Za-z0-9]{1,15}$/;

// HTML "valid floating-point number" grammar (NB-1059). Exponent text stays valid:
// the edit form seeds quantity with String(n), and String(0.00000001) is "1e-8".
// Rejects what Number() alone accepts: hex/binary/octal, a leading "+", "1.", "Infinity".
export const ASSET_NUMBER_RE = /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/;

export const ASSET_REQUIRED_MESSAGE = "name, amount, currency, and category_id are required";

export interface AssetFieldValues {
  name?: string;
  amount?: number;
  currency?: string;
  category_id?: string;
  notes?: string | null;
  crypto_symbol?: string | null;
  metal_symbol?: string | null;
  quantity?: number | null;
}

export type AssetValidationResult = { ok: true; values: AssetFieldValues } | { ok: false; message: string };

interface FormLike {
  get(name: string): FormDataEntryValue | null;
}
type Mode = "create" | "update";

// Same rule as the goals route: exponent text counts as more than 2 decimals.
function hasMoreThanTwoDecimals(value: number): boolean {
  const text = String(value);
  if (text.includes("e") || text.includes("E")) return true;
  const dot = text.indexOf(".");
  return dot !== -1 && text.length - dot - 1 > 2;
}

function parseNumber(field: string, trimmed: string, max: number): { value: number } | { message: string } {
  // `Number()` reads the whole string ("12abc" -> NaN), unlike `parseFloat`,
  // which prefix-parses ("12abc" -> 12). Infinity/NaN fail the finite check.
  if (!ASSET_NUMBER_RE.test(trimmed)) return { message: `${field} must be a number` };
  const value = Number(trimmed);
  if (!Number.isFinite(value)) return { message: `${field} must be a number` };
  if (value < 0) return { message: `${field} must not be negative` };
  if (value > max) return { message: `${field} must be at most ${max}` };
  return { value };
}

export function validateAssetFields(form: FormLike, mode: Mode): AssetValidationResult {
  const values: AssetFieldValues = {};
  const fail = (message: string): AssetValidationResult => ({ ok: false, message });

  // Returns the raw string, null when absent, or an error message for a file.
  const read = (field: string): { raw: string | null } | { message: string } => {
    const entry = form.get(field);
    if (entry === null) return { raw: null };
    if (typeof entry !== "string") return { message: `${field} must be a text value` };
    return { raw: entry };
  };

  const required = ["name", "amount", "currency", "category_id"] as const;
  for (const field of required) {
    const r = read(field);
    if ("message" in r) return fail(r.message);
    if (r.raw === null) {
      if (mode === "create") return fail(ASSET_REQUIRED_MESSAGE);
      continue;
    }
    if (r.raw.trim() === "") {
      return fail(mode === "create" ? ASSET_REQUIRED_MESSAGE : `${field} must not be empty`);
    }
  }

  const name = read("name");
  if ("raw" in name && name.raw !== null) {
    const trimmed = name.raw.trim();
    if (trimmed.length > ASSET_NAME_MAX) return fail(`name must be at most ${ASSET_NAME_MAX} characters`);
    values.name = trimmed;
  }

  const amount = read("amount");
  if ("raw" in amount && amount.raw !== null) {
    const parsed = parseNumber("amount", amount.raw.trim(), ASSET_AMOUNT_MAX);
    if ("message" in parsed) return fail(parsed.message);
    if (hasMoreThanTwoDecimals(parsed.value)) return fail("amount must have at most 2 decimal places");
    values.amount = parsed.value;
  }

  const currency = read("currency");
  if ("raw" in currency && currency.raw !== null) {
    if (!(ASSET_CURRENCIES as readonly string[]).includes(currency.raw)) {
      return fail(`currency must be one of ${ASSET_CURRENCIES.join(", ")}`);
    }
    values.currency = currency.raw;
  }

  const categoryId = read("category_id");
  if ("raw" in categoryId && categoryId.raw !== null) {
    if (categoryId.raw.length > ASSET_CATEGORY_ID_MAX) {
      return fail(`category_id must be at most ${ASSET_CATEGORY_ID_MAX} characters`);
    }
    values.category_id = categoryId.raw;
  }

  const notes = read("notes");
  if ("message" in notes) return fail(notes.message);
  if (notes.raw !== null) {
    if (notes.raw.length > ASSET_NOTES_MAX) return fail(`notes must be at most ${ASSET_NOTES_MAX} characters`);
    values.notes = notes.raw !== "" ? notes.raw : null;
  }

  for (const field of ["crypto_symbol", "metal_symbol"] as const) {
    const sym = read(field);
    if ("message" in sym) return fail(sym.message);
    if (sym.raw === null) continue;
    if (sym.raw === "") {
      values[field] = null;
    } else if (!ASSET_SYMBOL_RE.test(sym.raw)) {
      return fail(`${field} must be 1-15 letters or digits`);
    } else {
      values[field] = sym.raw;
    }
  }

  const quantity = read("quantity");
  if ("message" in quantity) return fail(quantity.message);
  if (quantity.raw !== null) {
    const trimmed = quantity.raw.trim();
    if (trimmed === "") {
      values.quantity = null;
    } else {
      const parsed = parseNumber("quantity", trimmed, ASSET_QUANTITY_MAX);
      if ("message" in parsed) return fail(parsed.message);
      values.quantity = parsed.value;
    }
  }

  return { ok: true, values };
}
