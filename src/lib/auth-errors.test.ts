import { describe, expect, it } from "vitest";
import { signInErrorMessage } from "@/lib/auth-errors";

describe("signInErrorMessage", () => {
  it("maps invalid_credentials", () => {
    expect(signInErrorMessage("invalid_credentials")).toBe("Invalid email or password.");
  });
  it("maps not_configured", () => {
    expect(signInErrorMessage("not_configured")).toBe("Sign-in is temporarily unavailable.");
  });
  it("maps any other value to the generic message", () => {
    expect(signInErrorMessage("anything else")).toBe("Invalid email or password.");
  });
  it("returns null for null and empty", () => {
    expect(signInErrorMessage(null)).toBeNull();
    expect(signInErrorMessage("")).toBeNull();
  });
  it("never renders a crafted value", () => {
    expect(signInErrorMessage("Your account is suspended, call +48 123 456 789")).toBe("Invalid email or password.");
  });
});
