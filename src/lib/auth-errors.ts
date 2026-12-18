// Maps the `error` query param of /auth/signin to a fixed, safe message.
// The query text itself is never rendered.

export function signInErrorMessage(param: string | null): string | null {
  if (param === null || param === "") return null;
  if (param === "not_configured") return "Sign-in is temporarily unavailable.";
  return "Invalid email or password.";
}
