import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { FALLBACK_ERROR_MESSAGE, logAuthError, messageFor, serverError } from "@/lib/api-error";

let spy: MockInstance<typeof console.error>;

beforeEach(() => {
  spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  spy.mockRestore();
});

const TEXTS: [string, string][] = [
  ["FETCH_FAILED", "Could not load data. Please try again."],
  ["CREATE_FAILED", "Could not save. Please try again."],
  ["INSERT_FAILED", "Could not save. Please try again."],
  ["UPDATE_FAILED", "Could not save changes. Please try again."],
  ["DELETE_FAILED", "Could not delete. Please try again."],
  ["RESTORE_FAILED", "Failed to restore backup"],
  ["REORDER_FAILED", "Failed to reorder assets"],
];

describe("serverError", () => {
  it.each(TEXTS)("%s -> its fixed text, status 500", async (code, text) => {
    const res = serverError(code, { message: "db text" }, "x GET");
    expect(res.status).toBe(500);
    expect(res.headers.get("Content-Type")).toBe("application/json");
    const body = (await res.json()) as { error: Record<string, unknown> };
    expect(body.error.code).toBe(code);
    expect(body.error.message).toBe(text);
    expect("context" in body.error).toBe(false);
  });

  it("unknown code -> fallback", async () => {
    const res = serverError("WHATEVER", new Error("x"), "x GET");
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error).toEqual({ code: "WHATEVER", message: "Something went wrong. Please try again." });
    expect(FALLBACK_ERROR_MESSAGE).toBe("Something went wrong. Please try again.");
  });

  it("prototype keys give the fallback", () => {
    expect(messageFor("toString")).toBe(FALLBACK_ERROR_MESSAGE);
    expect(messageFor("__proto__")).toBe(FALLBACK_ERROR_MESSAGE);
  });

  it("logs exactly once with where, code, message and error code", () => {
    serverError("UPDATE_FAILED", { message: "boom text", code: "23514" }, "assets/[id] PUT");
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith("[api] assets/[id] PUT UPDATE_FAILED: boom text (23514)");
  });

  it("omits the error code suffix when absent", () => {
    serverError("FETCH_FAILED", new Error("only msg"), "tags GET");
    expect(spy).toHaveBeenCalledWith("[api] tags GET FETCH_FAILED: only msg");
  });

  it.each([[null], [undefined], [42], [{}], ["plain string"], [Object.freeze({ code: 1 })]])(
    "does not throw on %j",
    (input) => {
      expect(() => serverError("FETCH_FAILED", input, "x GET")).not.toThrow();
      expect(spy).toHaveBeenCalledTimes(1);
    },
  );

  it("uses a string error as the message", () => {
    serverError("FETCH_FAILED", "plain string", "x GET");
    expect(spy).toHaveBeenCalledWith("[api] x GET FETCH_FAILED: plain string");
  });
});

describe("logAuthError", () => {
  it("logs code, status and name but not the message", () => {
    logAuthError("auth/signin POST", {
      code: "invalid_credentials",
      status: 400,
      name: "AuthApiError",
      message: "SECRET",
    });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith("[auth] auth/signin POST: code=invalid_credentials status=400 name=AuthApiError");
  });
  it("uses - for missing fields and tolerates null", () => {
    logAuthError("auth/signin POST", {});
    logAuthError("auth/signin POST", null);
    expect(spy).toHaveBeenNthCalledWith(1, "[auth] auth/signin POST: code=- status=- name=-");
    expect(spy).toHaveBeenNthCalledWith(2, "[auth] auth/signin POST: code=- status=- name=-");
  });
});
