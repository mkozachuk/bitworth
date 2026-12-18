// Shared 500 response for API routes. The database error text goes to the
// server log only; the client gets a fixed message per error code.

export const API_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  FETCH_FAILED: "Could not load data. Please try again.",
  CREATE_FAILED: "Could not save. Please try again.",
  INSERT_FAILED: "Could not save. Please try again.",
  UPDATE_FAILED: "Could not save changes. Please try again.",
  DELETE_FAILED: "Could not delete. Please try again.",
  RESTORE_FAILED: "Failed to restore backup",
  REORDER_FAILED: "Failed to reorder assets",
};

export const FALLBACK_ERROR_MESSAGE = "Something went wrong. Please try again.";

export function messageFor(code: string): string {
  return Object.hasOwn(API_ERROR_MESSAGES, code) ? API_ERROR_MESSAGES[code] : FALLBACK_ERROR_MESSAGE;
}

function logError(line: string): void {
  // eslint-disable-next-line no-console
  console.error(line);
}

function readProp(err: unknown, key: string): unknown {
  if ((typeof err !== "object" && typeof err !== "function") || err === null) return undefined;
  try {
    return (err as Record<string, unknown>)[key];
  } catch {
    return undefined;
  }
}

function describeProp(err: unknown, key: string): string {
  const value = readProp(err, key);
  return typeof value === "string" || typeof value === "number" ? String(value) : "-";
}

export function serverError(code: string, err: unknown, where: string): Response {
  const rawMessage = readProp(err, "message");
  const msg = typeof rawMessage === "string" ? rawMessage : typeof err === "string" ? err : "unknown error";
  const errCode = readProp(err, "code");
  const suffix = typeof errCode === "string" || typeof errCode === "number" ? ` (${String(errCode)})` : "";
  logError(`[api] ${where} ${code}: ${msg}${suffix}`);
  return new Response(JSON.stringify({ error: { code, message: messageFor(code) } }), {
    status: 500,
    headers: { "Content-Type": "application/json" },
  });
}

export function logAuthError(where: string, err: unknown): void {
  logError(
    `[auth] ${where}: code=${describeProp(err, "code")} status=${describeProp(err, "status")} name=${describeProp(err, "name")}`,
  );
}
